// Types for workshop.page.mjs (the Workshop's shell: its top bar, the Library and the routes, whose text Home's script
// carries), the shapes it reads from Home's Workshop routes (./workshop-view.mts pins its answers to these), and the
// context shared with request forms, the run log and the bench. Imports only page-safe files: a .mts import would drag Node
// code into the page check.
import type { ReviewKit } from './review-kit.page.mjs';
import type { ObjectScope } from './game-object-data.d.mts';
import type { WorkshopLogic, WorkshopLogicFn, WsCost, WsPlanStage } from './workshop-logic.page.mjs';
import type { ReviewView, SoundView } from './review-media.page.mjs';
import type { TakePageData } from './review-take.page.mjs';
import type { ResultPageData } from './review-result.page.mjs';
import type { WsRunsFn, WsRunsLogicFn } from './workshop-runs.page.mjs';
import type { ArtViewerFn } from './art-viewer.page.mjs';
import type { ColourKitFn } from './colour-picker.page.mjs';
import type { WsLookFn, WsLookItem } from './workshop-look.page.mjs';
import type { ClipData, ClipPlayerFn, ClipPlaying, ClipTiming } from './review-result.page.mjs';
import type { BenchLogicFn, BenchNote, BenchViewFn } from './bench.page.mjs';
import type { BenchPanelApi, BenchPanelCtx } from './bench-panel.page.mjs';
import type { NotesPanelFn } from './notes-panel.page.mjs';
import type { CreateSeed, CreateViewFn } from './bench-create.page.mjs';
import type { CreateLogicFn } from './bench-create-logic.page.mjs';
import type { WsSheetField } from './workshop-logic.page.mjs';

/** A pick's or an approval's review as `api/review` gives it: the kind's data, with its kind, id and version. */
export type WsReview = ((TakePageData & { readonly kind: 'take' }) | (ResultPageData & { readonly kind: 'result' })) & { readonly id: string; readonly version: string };
/** What `api/review` answers: the review, nothing new, or none such. */
export type WsReviewAnswer = { readonly review: WsReview } | { readonly same: true } | { readonly none: true };

/** What a picture measured (each null when not measured). */
export interface WsMeasured { readonly kind: string | null; readonly w: number | null; readonly h: number | null; readonly colours: number | null; readonly frames: number | null; readonly alpha: string | null; readonly faces?: number }
/** A check that failed: the check, the measures it failed on (a measure key, or with its limit), the limit. */
export interface WsFailed { readonly check: string | null; readonly code?: string | null; readonly measures: readonly (string | { readonly measure: string; readonly limit?: string | number | null })[]; readonly limit?: string | number | null; readonly frames?: Readonly<Record<string, readonly number[]>> }
/** A wait: on whom, what, the run, step, result and request it is about, since when, the review that answers it. */
export interface WsWait { readonly who: string; readonly what: string; readonly run: string | null; readonly step: string | null; readonly stepTitle?: string | null; readonly result: string | null; readonly request: number | null; readonly since: string | null; readonly review: string | null; readonly failed: WsFailed | string | null; readonly pictures: readonly string[]; readonly thing?: string; readonly mesh?: { readonly takes: number } | null;
  /** Under a result that waits for approval: the checks that never ran because the run was asked to skip them; else null. */
  readonly notChecked?: WsNotChecked | null }
/**
 * Checks that never ran under a result (`recipe run --skip`): their step ids, who asked (`owner`: the person; `agent`: the
 * agent on its own) and the words to show ("Not checked: step check, skipped by the agent on its own").
 */
export interface WsNotChecked { readonly checks: readonly string[]; readonly by: 'owner' | 'agent'; readonly say: string }
/** Where a run stands. */
export interface WsStanding {
  readonly state: string; readonly who: string | null; readonly what: string | null; readonly by: string | null; readonly rule: string | null; readonly at: string | null; readonly replacedBy: string | null; readonly review: string | null; readonly asideAfter: boolean;
  /** A file of it is what the game loads now (a result set aside after it shipped, too). */
  readonly inGame?: boolean;
  /** A run closed because its fork's result shipped (state `cancelled`): the fork's run id, else absent or null. */
  readonly supersededBy?: string | null;
}
/** What the game loads at a path. */
export interface WsLoaded { readonly path: string; readonly run: string | null; readonly result: string | null; readonly part: string | null; readonly file: string }
/** A request as the data joins it to a thing. */
export interface WsRequestRef { readonly n: number; readonly kind: string; readonly state: string; readonly run?: string | null; readonly step?: string | null; readonly started?: string | null; readonly recipe?: string | null; readonly name?: string | null }
/** A thing's small river. */
export interface WsMini { readonly stages: number; readonly lanes: readonly { readonly from: number; readonly to: number; readonly made: number; readonly parent: number | null; readonly state: string }[] }
/** What made a file no recipe run made: for a card, and in full. */
export interface WsMade { readonly word: string; readonly long: string }
/** A thing as the Library shows it. */
export interface WsThingCard {
  readonly id: string; readonly name: string; readonly kind: string | null; readonly aspect: string | null; readonly recipe: { readonly id: string; readonly title: string } | null;
  readonly brief: string | null; readonly paths: readonly string[]; readonly loads: readonly WsLoaded[]; readonly byHand: boolean; readonly made: WsMade | null;
  readonly runs: readonly string[]; readonly inGame: boolean; readonly waiting: boolean; readonly setAside: boolean;
  readonly standing: WsStanding | null; readonly waits: readonly WsWait[];
  /** For a mesh (`mesh`) each picture is its run's shot. */
  readonly pictures: { readonly shipped: string | null; readonly waiting: string | null; readonly latest?: string | null; readonly mesh?: boolean;
    readonly shippedRun?: string; readonly waitingRun?: string; readonly latestRun?: string;
    readonly frames?: Readonly<Record<string, { readonly w: number; readonly h: number; readonly timing?: Pick<ClipData, 'cols' | 'rows' | 'durationsMs' | 'loop'> }>> };
  readonly mini: WsMini; readonly counts: { readonly runs: number; readonly takes: number }; readonly at: string | null;
  /** The box the Library puts it in: the art aspect its runs name, else its recipe's title. */
  readonly group?: string | null;
  /** The recipe's own word for what it makes ("sprite", "clip"). */
  readonly kindWord?: string | null;
}
/** The Library. */
export interface WsLibrary {
  readonly things: readonly WsThingCard[]; readonly owner: readonly WsWait[]; readonly agent: readonly WsWait[];
  readonly counts: { readonly things: number; readonly runs: number; readonly takes: number };
  readonly requests: readonly WsRequestRef[]; readonly damaged: readonly { readonly run: string; readonly why: string }[]; readonly version: string;
  /** What the agent or a stand-in approved, grouped by batch (or by day for runs with no batch), and how many. */
  readonly approvals?: { readonly groups: readonly WsApprovalGroup[]; readonly count: number };
  /** Every request handed in, by number: the thing it belongs to (null: none yet). */
  readonly requestThings?: Readonly<Record<string, string | null>>;
  /** Every request handed in, by number: the run it became (null: none yet), found once it is done and no longer open. */
  readonly requestRuns?: Readonly<Record<string, string | null>>;
}
/** A result the agent or a stand-in approved: its thing, run, who and under what, its picture, where it stands, whether the owner may set it aside now. */
export interface WsApproval {
  readonly thing: string; readonly name: string; readonly run: string; readonly n: number; readonly result: string;
  readonly by: string; readonly rule: string | null; readonly why: string | null; readonly at: string; readonly batch: string | null;
  readonly picture: string | null; readonly mesh: boolean; readonly state: string; readonly canSetAside: boolean;
}
/** A group of the list: a batch, or a day (`YYYY-MM-DD`) of runs with no batch. */
export interface WsApprovalGroup { readonly batch: string | null; readonly day: string | null; readonly items: readonly WsApproval[] }
/** The grid the clean used for this take (a cell can be fractional), its input and the operations on it. */
export interface WsClean {
  readonly canvas: readonly [number, number]; readonly cell: readonly [number, number]; readonly native: readonly [number, number];
  readonly method: string | null; readonly forcedCell: boolean; readonly trimmed: boolean; readonly cleared: boolean | null;
  readonly fitted: boolean; readonly placed: boolean; readonly sample: string | null; readonly merge: number | null;
  readonly alphaThreshold: number | null; readonly paletteColours: number | null;
}
/** A take in a cell. */
export interface WsTake { readonly key: string; readonly step: string; readonly attempt: number; readonly index: number | null; readonly holder: string; readonly src: string | null; readonly measured: WsMeasured | null; readonly current: boolean; readonly output?: string; readonly resampled?: { readonly from: string; readonly to: string; readonly words: string } | null; readonly item?: string | null; readonly stream?: boolean;
  readonly clean?: WsClean | null;
  /** A mesh take: `model` the 3D viewer's address (a .glb), `shot` the picture that stands for it (its run's shot), or null. */
  readonly mesh?: boolean; readonly model?: string | null; readonly shot?: string | null;
  /** A sound take's address, played on the stage; null for any other. */
  readonly sound?: string | null;
  /** A file that is no picture, written beside a picture of its attempt (a drawn picture's script, a sheet's frame data): that picture's output. It is that take's file, never a take of its own (not counted, numbered or picked); null for a take. */
  readonly beside?: string | null;
  /** A picture placed on a ground: the whole number the thing was drawn at there, else null. */
  readonly scale?: number | null;
  /** A take that is no picture and no mesh (a script, a data file): the number its text is asked by (`api/workshop-text?n=`), else null. */
  readonly text?: number | null;
  /** A sheet whose step wrote its frame data beside it: the clip it plays, else null. */
  readonly clip?: ClipData | null;
  /**
   * A placed picture's inset (the `placed` take only): the sprite with a margin of its own size around it, enlarged by a
   * whole number (`scale`, over the placed picture; null where not known); for a clip a sheet that plays (`clip`).
   */
  readonly inset?: { readonly src: string; readonly w: number | null; readonly h: number | null; readonly scale: number | null; readonly clip: ClipData | null } | null;
  /** The words its step gave the picture (a shot's "three-quarter from above", a clip strip's name, a place on no capture), else null. */
  readonly label?: string | null;
  /**
   * A painted take's art measure, as the run's clean will find it: `ok` (a tick) when the clean makes the size asked of
   * it, else a miss with its `code`; `grid` whether a pixel grid was read; `art` its size in art pixels; `size` the size
   * asked; `how` as-is, placed, fitted (whole art pixels left out) or resampled; `text` one line of it. Null when not measured.
   */
  readonly art?: { readonly ok: boolean; readonly grid: boolean; readonly art: readonly [number, number] | null; readonly size: readonly [number, number] | null; readonly how: 'as-is' | 'placed' | 'fitted' | 'resampled' | null; readonly code: string | null; readonly text: string } | null }
/**
 * A check's outcome: `pass`, `fail`, or (a stage's check) `skipped` when a check of the stage was skipped (`--skip`) and
 * none failed: never read as passed.
 */
export interface WsCheck {
  readonly outcome: string; readonly code: string | null; readonly misses: readonly string[]; readonly measured: Readonly<Record<string, string | number | boolean>>;
  /** What each measure it holds to was asked to be, pass or fail (by the measure's key); none from a check that does not say. */
  readonly limits?: Readonly<Record<string, string | number>>;
}
/**
 * One run's steps of one stage. `state` is the most pressing of its steps' states (`skipped` when all were); `skipped` says
 * why all were, the run state's reasons: `owner` when the owner asked to skip it, `agent` when the agent skipped it on its
 * own (`recipe run --skip`: never run, never passed).
 */
export interface WsCell {
  readonly stage: string; readonly steps: readonly string[]; readonly state: string; readonly skipped: string | null; readonly madeIn: string | null;
  readonly takes: readonly WsTake[]; readonly current: string | null;
  readonly pick: { readonly take: string | null; readonly by: string | null; readonly via: string | null; readonly at: string | null } | null;
  readonly measured: WsMeasured | null; readonly check: WsCheck | null; readonly attempts: number; readonly paidCalls: number;
  /** The newest error of its steps while it failed or is unclear, with what a refusal measured (WsRefusalMeasure; absent where it measured nothing). */
  readonly error: WsAttemptError | null;
  /**
   * Where the subject of its check is (a check stage: the check `check` names): [x, y, width, height] in the checked
   * picture's own pixels (a clip's on its sheet), and for a clip the frame it is of (`boxFrame`, from 1); null where none was said.
   */
  readonly box?: readonly [number, number, number, number] | null; readonly boxFrame?: number | null;
  /** The provider job of its service step's newest attempt (the last of its steps that has one), or null. */
  readonly job?: WsJob | null;
  readonly evidence?: boolean;
  /** The check that failed in it, with what it failed on. */
  readonly failed?: WsFailed | null;
  /** The picture that stands for a stage another recipe made (an animated sprite's master). */
  readonly face?: WsTake | null;
}
/** What a fork changed. */
export interface WsChange { readonly stage: string | null; readonly step: string | null; readonly what: string; readonly name: string; readonly from: string | null; readonly to: string | null; readonly unit?: string | null; readonly hashes?: readonly [string | null, string | null]; readonly words?: { readonly from: string | null; readonly to: string | null } }
/** A run's lane. */
export interface WsLane {
  readonly run: string; readonly n: number; readonly createdAt: string | null; readonly by: string | null; readonly rel: string;
  readonly parent: { readonly run: string; readonly step: string; readonly stage: string | null } | null;
  readonly entry: { readonly step: string; readonly stage: string | null; readonly brought?: readonly WsBrought[] } | null;
  /** Its run's brief. */
  readonly brief?: string | null;
  readonly stopAt: string | null; readonly preset: string | null; readonly presetTitle?: string | null; readonly committed: boolean; readonly damaged: readonly string[];
  readonly standing: WsStanding; readonly cells: readonly (WsCell | null)[]; readonly changes: readonly WsChange[]; readonly requests: readonly number[];
  /** It makes again a result the owner set aside after it shipped. */
  readonly remake?: boolean;
  /** The result its Result shows: its name, the step and stage it comes from, approved, set aside or neither yet; null for a run that stops at a step. */
  readonly result?: { readonly name: string; readonly step: string; readonly stage: string; readonly state: 'approved' | 'set aside' | 'open' } | null;
  /** Every result the run works on, in the recipe's order. */
  readonly results?: readonly WsLaneResult[];
}
/**
 * A result of a run (recipes/workshop-data.mts LaneResult): its name, and its part's (`item`) where it is one of several
 * parts of one piece of work; the step it names; how it was answered; the review that asks the owner for it while it
 * waits on them; its very take, whatever made it (a step, a pick, the run a fork kept it from), null before there is one.
 */
export interface WsLaneResult { readonly name: string; readonly item: string | null; readonly step: string | null; readonly state: 'open' | 'approved' | 'set aside'; readonly review: string | null; readonly take: WsTake | null }
/**
 * What a lane was entered with: a take of another run (its run, number, take and thing), or a file (its path, its thing,
 * the run that shipped it); the stage whose output it stands for in the lane, and its picture as that run keeps it.
 */
export interface WsBrought {
  readonly port?: string; readonly run?: string | null; readonly n?: number | null; readonly take?: string | null; readonly path?: string | null;
  readonly thing?: string | { readonly id: string; readonly name: string } | null;
  readonly stage?: string | null; readonly src?: string | null;
}
/** An end of a line. */
export interface WsEnd { readonly lane?: string; readonly stage?: string; readonly node?: string; readonly path?: string | null; readonly run?: string | null; readonly thing?: string | null; readonly take?: string | null }
/** A line of the river. */
export interface WsLine { readonly kind: string; readonly from: WsEnd; readonly to: WsEnd; readonly state: string; readonly stream?: boolean }
/** A thing's history. */
export interface WsThing {
  readonly id: string; readonly name: string; readonly kind: string | null; readonly aspect: string | null; readonly recipe: { readonly id: string; readonly title: string } | null;
  readonly brief: string | null; readonly paths: readonly string[]; readonly loads: readonly WsLoaded[]; readonly byHand: boolean; readonly made: WsMade | null;
  readonly stages: readonly { readonly word: string; readonly steps: readonly string[] }[];
  /** The names its stages are shown by, by stage word (only those with one: any other is shown by its word). */
  readonly stageTitles?: Readonly<Record<string, string>>;
  readonly lanes: readonly WsLane[]; readonly lines: readonly WsLine[]; readonly requests: readonly WsRequestRef[];
  readonly files: readonly { readonly path: string; readonly receipts: readonly string[]; readonly record: boolean; readonly made: WsMade; readonly src: string | null }[];
  readonly version: string;
  readonly group?: string | null; readonly kindWord?: string | null;
  /** The runs the head names, in order: the run in the game, then what waits on the owner, then the rest. */
  readonly pills?: readonly string[];
  /** The brief dock: each distinct brief with the runs that have it, the paths in the game, its role. */
  readonly briefDock?: { readonly briefs: readonly { readonly brief: string; readonly runs: readonly string[] }[]; readonly paths: readonly string[]; readonly role: string | null };
}
/**
 * What a refusal measured, as numbers: the clean's `art` (the subject in art pixels, where a grid was read), `asked` (the
 * size asked) and `canvas` (the picture's own size); the frames step's `frames` (found against asked), `pose` (the
 * largest pose in art pixels) and `frame` (the frame it must fit). Each pair is [width, height]; only what was measured.
 */
export interface WsRefusalMeasure {
  readonly art?: readonly [number, number]; readonly asked?: readonly [number, number]; readonly canvas?: readonly [number, number];
  readonly frames?: { readonly found: number; readonly asked: number }; readonly pose?: readonly [number, number]; readonly frame?: readonly [number, number];
}
/** An attempt's error: its code, its message, and what a refusal measured. */
export interface WsAttemptError { readonly code: string; readonly message: string; readonly measured?: WsRefusalMeasure }
/** An attempt of a step. */
export interface WsAttempt {
  readonly n: number; readonly cause: string | null; readonly outcome: string | null; readonly startedAt: string; readonly seconds: number | null; readonly error: WsAttemptError | null; readonly paidCall: boolean; readonly stale: boolean;
  /** A service attempt's provider job: its newest job, until when its result is kept, when it last answered, a lost create. */
  readonly job?: WsJob | null;
  /** Agent work: an attempt of it, and the seconds the run waited for it, hand-over to hand-in (null where not known). */
  readonly agent?: true; readonly waited?: number | null;
}
/** A service attempt's provider job in short. */
export interface WsJob { readonly stage: string; readonly job: string | null; readonly keptUntil: string | null; readonly lastAnswered: string | null; readonly lost: boolean }
/** What a run request can cost, priced when it was saved (no balance read on a page). */
export interface WsPrice { readonly steps: readonly { readonly step: string; readonly provider: string | null; readonly calls: number; readonly known: boolean; readonly units?: 'credits' | 'usd'; readonly amount?: number; readonly best?: number; readonly usd?: number; readonly label: string; readonly lack?: string }[]; readonly balance: 'not read'; readonly at?: string | null }
/** An option on a rail. */
export interface WsRailValue {
  readonly option: string; readonly label: string; readonly value: string | null; readonly by: string; readonly type: string | null; readonly values: readonly string[] | null; readonly used: string | null;
  /** What its contract declares: the unit, the default (a value or `auto`, with a short note), a hint, a number's range. */
  readonly unit?: string | null; readonly default?: string | null; readonly note?: string | null; readonly hint?: string | null; readonly min?: number | null; readonly max?: number | null;
  /** A fork's parent's value where this run's differs; the preset's name where the preset set it. */
  readonly was?: string | null; readonly preset?: string | null;
}
/** A recipe input a step reads, that a redo changes; `from`: the step such a redo starts at (the first that runs on it). */
export interface WsRailInput { readonly name: string; readonly label: string; readonly type: string; readonly value: string | null; readonly values: readonly string[] | null; readonly unit: string | null; readonly min: number | null; readonly max: number | null; readonly was: string | null; readonly from?: string | null }
/** A run, opened. */
export interface WsDock {
  readonly run: string; readonly thing: string | null;
  readonly status: {
    readonly running: { readonly step: string; readonly seconds: number; readonly usual: { readonly seconds: number; readonly from: string } | null } | null;
    readonly worker: { readonly held: boolean; readonly stopped: boolean; readonly ageSec: number | null };
    readonly replacedBy: string | null;
    readonly failed?: WsFailed | null;
  } | null;
  readonly steps: readonly {
    readonly id: string; readonly stage: string; readonly title: string; readonly kind: string | null; readonly stepType: string | null; readonly variant: string | null; readonly paid: boolean; readonly cost?: WsCostState;
    /** Direct step dependencies, and the recipe input names in the step's bindings and settings. */
    readonly reads: readonly string[]; readonly inputs: readonly string[];
    readonly state: string; readonly skipped: string | null; readonly madeIn: string | null; readonly attempts: readonly WsAttempt[]; readonly takes: number; readonly current: string | null;
    readonly continue: { readonly step: string; readonly input: string } | null;
    /** What the store would take now: a re-roll, a fork here, a continue from its takes; what a fork here makes again. */
    readonly can?: { readonly reroll: boolean; readonly fork: boolean; readonly continue: boolean; readonly takes?: Readonly<Record<string, boolean>>; readonly remake?: readonly string[] | null };
    /** A pick made without asking (one take), or the step whose one take it picked: the way makes one take. */
    readonly alone?: boolean;
  }[];
  /** The names its stages are shown by, by stage word (only those with one: any other is shown by its word). */
  readonly stageTitles?: Readonly<Record<string, string>>;
  /** A run of it again, as the store's own: only for a whole run (from the first step, nothing brought, not a fork). */
  readonly again?: boolean;
  /** The new run the dock offers: the fields its sheet sends and the inputs it fills in; null where none would be taken. */
  readonly newRun?: { readonly fields: Readonly<Record<string, string>>; readonly inputs: Readonly<Record<string, string>>; readonly kept: readonly WsKeptOption[]; readonly goes: readonly WsGoes[] } | null;
  /** The recipe input that holds the brief (its first required text input); null where it has none. */
  readonly briefInput?: string | null;
  readonly inputFiles: Readonly<Record<string, string>>;
  /** Where a continue came from (a run's number and take), or a brought file (its thing and path). */
  readonly from?: { readonly n?: number | null; readonly take?: string | null; readonly run?: string | null; readonly thing?: string | { readonly id: string; readonly name: string } | null; readonly path?: string | null } | null;
  readonly subject: string | null;
  readonly rails: readonly { readonly step: string; readonly basic: readonly WsRailValue[]; readonly advanced: readonly WsRailValue[]; readonly inputs?: readonly WsRailInput[] }[];
  /**
   * What it was made with: its brief, size (and its parent's where a fork changed it), look, preset, whether it can spend;
   * how it made the art (a preset's title), whether it is over, and the paid services its own steps called.
   */
  readonly facts?: { readonly brief: string | null; readonly action?: string; readonly size: string | null; readonly sizeWas: string | null; readonly look: string | null; readonly preset: string | null; readonly presetTitle?: string | null; readonly paid: boolean; readonly cost?: WsShelfCost | null; readonly labels: { readonly size: string; readonly look: string }; readonly sizeUnit: string | null; readonly way?: string | null; readonly over?: boolean; readonly spent?: readonly string[] };
  readonly standing: WsStanding; readonly waits: readonly WsWait[]; readonly requests: readonly WsRequestRef[]; readonly asked: string | null;
  readonly reviews: { readonly pick: string | null; readonly approval: string | null };
  readonly accounts: readonly string[]; readonly reusedAccounts: readonly string[]; readonly damaged: readonly string[]; readonly version: string;
  /** Its results the agent or a stand-in approved, each with whether the owner may set it aside now. */
  readonly agentApprovals?: readonly WsApproval[];
  /** Each result's name, with the step that made it. */
  readonly resultSteps?: Readonly<Record<string, string | null>>;
  /** The owner's reason for setting a result aside after it shipped, while that word stands. */
  readonly asideWhy?: string | null;
}
/** One stage down a thing's runs. */
export interface WsCompare {
  readonly thing: string; readonly stage: string; readonly scale: { readonly k: number; readonly known: boolean };
  /** The names its stages are shown by, by stage word (only those with one: any other is shown by its word). */
  readonly stageTitles?: Readonly<Record<string, string>>;
  readonly runs: readonly { readonly run: string; readonly n: number; readonly take: WsTake | null; readonly game: { readonly w: number; readonly h: number } | null }[];
  readonly differs: readonly { readonly what: string; readonly step: string | null; readonly name: string; readonly values: readonly (string | null)[]; readonly unit?: string | null; readonly defaults?: readonly boolean[] }[];
  /** What is the same in every run: each option some run sets, each input, the preset. */
  readonly same?: readonly { readonly what: string; readonly step: string | null; readonly name: string; readonly value: string | null; readonly unit: string | null }[];
  readonly version: string;
}
/** A recipe on the shelf (as `recipe list --json` and `recipe show --json` give it). */
export interface WsShelfRecipe {
  readonly id: string; readonly title?: unknown; readonly revision?: unknown; readonly summary?: unknown;
  /** Where it was read: shipped with PixelRiver, the game's own, the person's own (their home); a folder is never on the shelf. */
  readonly source: 'shipped' | 'game' | 'personal' | 'folder';
  /** The recipes of its id it takes the place of: the person's, the shipped one (in that order). */
  readonly hides: readonly ('personal' | 'shipped')[];
  /** Where it came from: `captured` from a game's work (its title then without "(captured)"), else `written`. */
  readonly origin?: 'captured' | 'written';
  readonly proven?: unknown; readonly captured?: unknown; readonly ok?: unknown; readonly makes?: unknown; readonly from?: unknown;
  readonly strip: unknown; readonly inputs: readonly unknown[]; readonly things: number; readonly runs: number;
  /** The defaults that cross the money line (each preset's own under `presets[].crosses`). */
  readonly crosses?: readonly WsCross[];
  /** Its stages and services as a run of its own values takes them here, each preset's, when its ways were judged, what it made here. */
  readonly stages: readonly WsShelfStage[]; readonly uses: readonly WsShelfService[]; readonly presets: readonly WsShelfPreset[];
  readonly checked: string | null; readonly here: WsShelfHere;
  /** The names its stages are shown by, by stage word (only those with one: any other is shown by its word). */
  readonly stageTitles?: Readonly<Record<string, string>>;
  /** What a run of its own values can spend (the dry run's reckoning); null when it does not check. */
  readonly cost?: WsShelfCost | null;
}
/** A plan's cost state, one set everywhere: `free`, `own-tool` (the agent's own image tool paints, spending nothing), `can-spend`. */
export type WsCostState = 'free' | 'can-spend' | 'own-tool';
/**
 * What a plan can spend, as `recipe check --dry-run` with the same words reckons it (recipes/spend.mts planCostOf): its
 * state; `paid`: a step can spend at all (a painting sent to the agent's own tool only for want of an OpenAI key counts:
 * said in `long`, never as the mark); the providers it pays, by card id and by name; the steps that can spend or use the
 * agent's own tool, by step id; its short words ("free", "own tool", "can spend: OpenAI"), the CLI's too, and its sentence.
 */
export interface WsShelfCost {
  readonly cost: WsCostState; readonly paid: boolean; readonly services: readonly string[]; readonly names: readonly string[];
  readonly steps?: Readonly<Record<string, Exclude<WsCostState, 'free'>>>; readonly words?: string; readonly long?: string;
}
/** A service a recipe's ways use: ready, missing (and the command that sets it up) or not checked; whether it can spend. */
export interface WsShelfService { readonly service: string; readonly name: string; readonly state: 'ready' | 'missing' | 'unchecked'; readonly fix: string | null; readonly paid: boolean }
/** One way of a step: its service, whether it can spend, ready (null: not checked), a candidate, the way taken here. */
export interface WsShelfWay { readonly id: string; readonly kind: string | null; readonly service: string | null; readonly name: string | null; readonly paid: boolean; readonly cost?: WsCostState; readonly ready: boolean | null; readonly fix: string | null; readonly candidate: boolean; readonly here: boolean }
/** One step of a stage on the shelf (recipes/workshop-data.mts ShelfStep). */
export interface WsShelfStep {
  readonly id: string; readonly title: string; readonly kind: string | null; readonly type: string | null;
  readonly service: string | null; readonly name: string | null; readonly ready: boolean | null; readonly fix: string | null;
  readonly paid: boolean; readonly candidate: boolean; readonly optional: boolean; readonly off: boolean;
  /** What it can spend in the way taken here (`paid` is `can-spend`), agent work whose tool can spend included. */
  readonly cost?: WsCostState;
  readonly ways: readonly WsShelfWay[]; readonly here: string | null;
  readonly use: { readonly recipe: string; readonly title: string | null; readonly steps: readonly WsShelfStep[] } | null;
  readonly options: readonly { readonly option: string; readonly label?: string; readonly value: unknown; readonly unit?: string | null }[];
}
export interface WsShelfStage { readonly stage: string; readonly steps: readonly WsShelfStep[] }
/** A preset: where it was read, its summary, the ways it names, whether it can spend, its stages and services. */
export interface WsShelfPreset {
  /** Options of other variants that the chosen methods do not support. */
  readonly excludedOptions?: readonly string[];
  readonly takes?: number | null;
  readonly name: string; readonly source: string; readonly summary: string | null; readonly variants: Readonly<Record<string, string>>; readonly paid: boolean;
  /** Its short name where a name belongs (one to three words: how it makes the asset); null when the preset gives none. */
  readonly title: string | null;
  readonly crosses: readonly WsCross[]; readonly stages: readonly WsShelfStage[]; readonly uses: readonly WsShelfService[];
  /** What a run of it can spend (the dry run's reckoning; `paid` is `cost.cost === 'can-spend'`); null when the recipe does not check. */
  readonly cost?: WsShelfCost | null;
  /** Whether a run of it can start here by the readiness facts kept (false: a way it names is not ready; null: not looked up). */
  readonly ready?: boolean | null;
}
/** What a recipe made here: things, those in the game, up to three pictures, the newest picture in the game, the owner's waits, open requests, its newest run. */
export interface WsShelfHere {
  readonly things: number; readonly inGame: number; readonly pictures: readonly { readonly src: string | null; readonly mesh: boolean }[];
  readonly example: string | null; readonly yours: number; readonly asked: readonly number[]; readonly last: string | null;
}
/** A default that crosses the money line: the step, the variant it runs, the first listed, whether it can spend, its sentence. */
export interface WsCross { readonly step: string; readonly variant: string; readonly first: string; readonly spends: boolean; readonly long: string }
/** The shelf. */
export interface WsShelf { readonly recipes: readonly WsShelfRecipe[]; readonly problems: unknown; readonly version: string }
/** A reply on a request. A question on a brief may offer choices and keep the owner's answer. */
export interface WsReply {
  readonly at: string; readonly status: string; readonly run: string | null; readonly say: string | null; readonly rev: number;
  readonly choices?: readonly string[]; readonly choiceId?: string; readonly answer?: string;
}
/** A run request as the page shows it. */
export interface WsRequestView {
  /** Scope of a change proposed from a game object. */
  readonly objectScope?: Readonly<ObjectScope>;
  readonly artRefs?: readonly { object: string; view: string; digest: string }[];
  readonly n: number; readonly kind: string; readonly state: string; readonly since: string; readonly sentAt: string; readonly recipe: string | null; readonly name: string | null;
  /** A request to change who approves the art (kind `approval`): the rule asked; null for any other kind. */
  readonly approval?: { readonly mode: string; readonly words: string | null } | null;
  /** Its recipe's title as its recipe.json gives it; null where that does not read. */
  readonly recipeTitle: string | null;
  readonly parentRun: string | null; readonly step: string | null; readonly entry: string | null;
  readonly take: { readonly run: string; readonly step: string; readonly output?: string; readonly attempt: number; readonly index?: number } | null;
  readonly preset: string | null; readonly set: Readonly<Record<string, string>>; readonly variants: Readonly<Record<string, string>>; readonly inputs: Readonly<Record<string, string>>;
  readonly note: string | null; readonly said: string | null; readonly run: string | null; readonly late: boolean;
  /** The agent's replies, oldest first (its card's thread). */
  readonly thread: readonly WsReply[];
  /** What the run can cost, priced when the request was saved; null for a re-roll and a request saved before requests were priced. */
  readonly price?: WsPrice | null;
  /** Whether the owner may take it back now (until the agent says a run of it is running). */
  readonly takeBack: boolean;
  /** Whether a hand-over gave the agent any revision of it (a take-back is then told to the agent). */
  readonly handed: boolean;
  /**
   * A new run: the path in the game each result goes to when approved (the thing's own, or one the request names), and
   * the results whose path holds a file it replaces; null for another kind and a request saved before requests carried paths.
   */
  readonly out?: Readonly<Record<string, string>> | null;
  readonly replaces?: readonly string[] | null;
  /**
   * A note (kind `note`): the stage of the step it is about (null for another kind), its points numbered as on its marked
   * picture (none for another kind), and its pictures as the owner marked them and as they saw them (null: not served).
   */
  readonly stage?: string | null;
  /** The frame selected in an animated take, counted from one. */
  readonly spriteFrame?: number;
  /** The selected model action and the whole milliseconds from its start. */
  readonly modelClip?: string;
  readonly modelTimeMs?: number;
  /** The model viewer's skeleton or weights view the note was made in, and the joint selected there. */
  readonly modelView?: 'skeleton' | 'weights';
  readonly modelJoint?: string;
  readonly points?: readonly WsNotePoint[];
  readonly marked?: string | null;
  readonly clean?: string | null;
  /** An edit to a note or an answer to a brief advances its revision from 1. */
  readonly rev?: number;
  readonly editedAt?: string | null;
  /**
   * A note: whether the owner gave its name (else it was made from its words), and whether it may be edited (not
   * deleted, and its points keep their marks: one sent before they did may not).
   */
  readonly named?: boolean;
  readonly editable?: boolean;
  /**
   * A new run that starts part way (`entry`): what it brings for each input of that step (a take word, or a brought file's
   * id); null for any other. The owner's references (take words and brought files' ids) and the look to match (a take
   * word or a thing's id), which the agent reads and the run does not take as inputs.
   */
  readonly bring?: Readonly<Record<string, string>> | null;
  readonly refs?: readonly string[];
  readonly like?: string | null;
  /**
   * A new run: the steps the owner skips (`--skip`, in recipe order; left out when it skips none) and the step it stops at
   * (`--stop-at`; left out when it runs to the end).
   */
  readonly skip?: readonly string[];
  readonly stop?: string | null;
}
/**
 * A point of a note: its number on the marked picture, change or keep, its tags (shape, colour, size, style, read, idea),
 * its words, and its mark in the picture's fractions (null: none, or a note sent before marks were kept).
 */
export interface WsNotePoint { readonly n: number; readonly mode: 'change' | 'keep'; readonly tags: readonly string[]; readonly text: string; readonly mark?: { readonly shape: string; readonly box: readonly number[]; readonly points?: readonly (readonly number[])[] } | null }
/** An input a step asks to be brought when a run starts there: its name and label, what kind of file, the facts it needs in words, and whether it can be left out. */
export interface WsEntryAsk { readonly input: string; readonly label: string; readonly kind: string; readonly needs: string; readonly optional: boolean }
/**
 * A step of a recipe as a start part way sees it: whether a run can start there (`why` not) and what it asks for;
 * whether a whole run can skip it (`skipWhy` not: a pick, the step a result comes from, a step a later step reads) and
 * stop at it.
 */
export interface WsEntryStep {
  readonly id: string; readonly stage: string; readonly title: string; readonly canStart: boolean; readonly why?: string; readonly asks: readonly WsEntryAsk[];
  readonly canSkip: boolean; readonly skipWhy?: string; readonly canStop: boolean;
  /** A pick whose source makes one take as the preset runs it: the run picks it without asking. */
  readonly alone?: boolean;
}
/** `api/workshop-entry`: the steps of a recipe (with a preset) a run can start at. */
export interface WsEntryAnswer { readonly steps: readonly WsEntryStep[] }
/** `api/workshop-fits`: whether a brought file or a take fits an ask; what it measures, the size the step makes of it, what it misses. */
export interface WsFitsAnswer {
  readonly ok: boolean; readonly measured: string; readonly becomes: string | null; readonly miss?: string;
  /**
   * A picture a sprite clean reads: what that clean does with it (placed as it is, fitted by whole art pixels, resampled),
   * its art's size as read and once resized ('22×16'), how large one art pixel is in the picture's own pixels (with
   * `art`, where over 1), and the clean's own line of it.
   */
  readonly how?: 'as-is' | 'placed' | 'fitted' | 'resampled'; readonly art?: string; readonly to?: string; readonly cell?: number; readonly long?: string;
}
/**
 * `api/workshop-cost` (the fields of a `workshop-request` send, as the create bench has them): what that run can spend,
 * as the request it becomes is priced and as `recipe check --dry-run` with its words reckons it; an input not given yet
 * stands in. `refused`: why the store would not take it as it is (its words, and the input it is about); `cost` null
 * for a request that makes no new run or whose cost is unknown. A complete new run gets the estimate its receipt
 * would show and the offer to echo on send.
 */
export type WsCostAnswer = { readonly cost: WsShelfCost | null; readonly methods?: string; readonly offer?: string; readonly price?: WsPrice; readonly needsSetup?: boolean } | { readonly refused: string; readonly field?: string };
/** What `workshop-bring` answers: the brought file's id, its picture's address, what it measures (and in words), whether a picture or a mesh; or why not. */
export type WsBringAnswer = { readonly ok: true; readonly id: string; readonly src: string | null; readonly measured: WsMeasured | null; readonly words: string; readonly kind: 'image' | 'mesh' } | { readonly ok: false; readonly error: string };
/**
 * Who approves the art, for the top bar: the rule pixelriver/project.json holds (mode null: not set; `unreadable`: it does
 * not read), and the newest request to change it while it is open or lately declined.
 */
export interface WsApprovalRule {
  readonly rule: { readonly mode: string | null; readonly words: string | null; readonly confirmed: boolean; readonly aspects: Readonly<Record<string, string>>; readonly unreadable: boolean };
  readonly request: WsRequestView | null;
  /** The requests to change it, newest first (at most RULE_REQUESTS_SHOWN; none taken back), for the sheet: a rule request starts no run, so no run's dock shows it. */
  readonly requests: readonly WsRequestView[];
  /** Who picks among a recipe run's takes, a choice of its own beside who approves: the agent, a stand-in or the person (null: not known), and in a few words with the setting that says so. */
  readonly picks?: { readonly by: 'agent' | 'stand-in' | 'person' | null; readonly words: string };
}
/** The answers of the Workshop's routes. */
export interface WsLibraryAnswer { readonly library: WsLibrary; readonly asked: readonly WsRequestView[]; readonly listening: boolean; readonly approval?: WsApprovalRule }
export interface WsThingAnswer { readonly thing: WsThing; readonly asked: readonly WsRequestView[]; readonly listening: boolean; readonly approval?: WsApprovalRule;
  /** Run notes, including retracted ones, are tracked separately from requests. */
  readonly notes?: readonly WsRequestView[] }
export interface WsDockAnswer { readonly dock: WsDock; readonly asked: readonly WsRequestView[]; readonly listening: boolean;
  /** The notes the owner sent on this run, and those that led to it (the run the agent's reply names), oldest first. */
  readonly notes?: readonly WsRequestView[] }
export interface WsCompareAnswer { readonly compare: WsCompare }
export interface WsShelfAnswer { readonly shelf: WsShelf; readonly methods?: string; readonly listening: boolean; readonly approval?: WsApprovalRule }
/** A file a run made shown as text: its name, its path in the game folder, its size, and its head (`cut`: there is more), or that it is binary. */
export type WsText = { readonly name: string; readonly path: string; readonly bytes: number; readonly kind: 'text'; readonly text: string; readonly cut: boolean } | { readonly name: string; readonly path: string; readonly bytes: number; readonly kind: 'binary' };
export interface WsTextAnswer { readonly text: WsText }
/**
 * A run as the runs list has it: its thing (id, name, the run's number there), recipe, preset, what it changed against
 * its parent, its stages (each by its most pressing state), where it stands, what waits in it that its row says, the step
 * a worker is at, whether a step not made yet can spend (`known`: false where the facts that say so were not looked
 * up) and the paid services it called, when it was made, its picture.
 */
export interface WsRunRow {
  readonly run: string; readonly thing: string | null; readonly name: string; readonly n: number;
  readonly recipe: { readonly id: string; readonly title: string } | null; readonly preset: string | null; readonly presetTitle?: string | null;
  readonly changes: readonly WsChange[]; readonly again: 'remake' | 'takes' | 'redo' | null;
  readonly stages: readonly { readonly word: string; readonly state: string; readonly reused: boolean; readonly failed: boolean }[];
  /** The names its stages are shown by, by stage word (only those with one: any other is shown by its word). */
  readonly stageTitles?: Readonly<Record<string, string>>;
  readonly standing: WsStanding; readonly wait: WsWait | null;
  readonly running: { readonly step: string; readonly stage: string; readonly since: string | null } | null;
  readonly paid: boolean; readonly known: boolean; readonly accounts: readonly string[]; readonly at: string | null;
  readonly picture: string | null; readonly mesh: boolean;
  /** What kind of file it makes (`audio`, `image`…; null before a custom run made one): the mark a row without a picture shows. */
  readonly kind?: string | null;
  /** A sheet's picture: its first frame's size (from its left top), so its thumbnail shows one pose; null for any other. */
  readonly frame?: { readonly w: number; readonly h: number } | null;
}
/** A request not carried out yet, as the runs list joins it: its thing, that thing's name and picture, whether what it makes again of the run it is about can spend (`known` as a run's). */
export interface WsAskedRow { readonly n: number; readonly thing: string | null; readonly name: string | null; readonly picture: string | null; readonly mesh: boolean; readonly paid: boolean | null; readonly known: boolean }
/** The runs list: every run newest first, the requests not carried out yet (with `asked`, their views), whether a session listens. */
export interface WsRunsAnswer { readonly runs: { readonly runs: readonly WsRunRow[]; readonly asked: readonly WsAskedRow[]; readonly version: string }; readonly asked: readonly WsRequestView[]; readonly listening: boolean; readonly approval?: WsApprovalRule }
/** Any answer: one of those with its version, nothing new, or none such, or a game folder that does not read. */
export type WsAnswer =
  | ((WsLibraryAnswer | WsThingAnswer | WsDockAnswer | WsCompareAnswer | WsShelfAnswer | WsRunsAnswer | WsTextAnswer | WsEntryAnswer | WsFitsAnswer | WsCostAnswer) & { readonly version: string; readonly now: string })
  | { readonly same: true; readonly now: string }
  | { readonly none: true; readonly now: string }
  | { readonly trouble: 'cannot-read'; readonly now: string };

/** What a send answers. */
export type WsSent = { readonly ok: true; readonly request: WsRequestView } | { readonly ok: true; readonly review: unknown; readonly request?: undefined } | { readonly ok: false; readonly error: string; readonly field?: string };

/** What every module of the Workshop shares: the kit, the logic, and the shell's helpers. */
export interface WsContext {
  readonly K: ReviewKit;
  readonly L: WorkshopLogic;
  /** The page's clock (the server's time, moved on locally). */
  now(): number;
  /** Move to an address of Home (`/workshop/...`). */
  go(to: string): void;
  /** Ask a route of the Workshop's (`api/<name>`); null when it does not answer. */
  ask(name: string, query: Readonly<Record<string, string>>): Promise<unknown>;
  /** Send a request or its take-back, or a review's answer (its form); the answer. */
  send(fields: Readonly<Record<string, string>>): Promise<WsSent>;
  /** Drop every answer kept and ask again soon (a refused send redraws from fresh data). */
  fresh(): void;
  /** Say something to a screen reader, and show it as a toast when `toast` (`o`: its glyph, and the long form heard and in its tip). */
  say(text: string, toast?: boolean, o?: { readonly icon?: string; readonly long?: string }): void;
  /** The rule for who approves the art and whether a session of the agent listens, as the page read them last (null: not read). */
  heard(): { readonly rule: WsApprovalRule['rule'] | null; readonly listening: boolean | null };
  /** The mark of what can spend, beside its three words. */
  paidMark(): HTMLElement;
  /** A take that is no picture (a script, a data file): a small file tile with its kind in one word. */
  /** A file that is no picture: its glyph by `kind` (a sound's wave) and its name in one word. */
  fileTile(name: string, size: number, kind?: string | null): HTMLElement;
  /** What stands for a file of a kind in a small box: its picture, a model's mark, or its file tile. */
  face(kind: string | null, src: string | null, size: number, opts?: { readonly m?: WsMeasured | null; readonly alt?: string }): HTMLElement;
  /** A picture of a take or result, in a box `size` px (or `w`×`h`), pixelated when it is small. */
  pic(src: string | null, size: number, opts?: { readonly w?: number; readonly h?: number; readonly m?: WsMeasured | null; readonly alt?: string; readonly crop?: number; readonly mesh?: boolean; readonly frame?: { readonly w: number; readonly h: number } | null }): HTMLElement;
  /** A mark (a round glyph): `kind` as standWords names it, with its long form. */
  mark(kind: string, long?: string | null): HTMLElement;
  /** The glyph of who did something. */
  who(by: string | null, size?: number): HTMLElement | null;
  /** The ask mark: what asks the agent carries it. */
  askMark(): HTMLElement;
  /** A button that asks the agent: the ask mark, its words, its long form. */
  askBtn(label: string, long: string, run: () => void, opts?: { readonly disabled?: boolean; readonly sm?: boolean; readonly fk?: string }): HTMLButtonElement;
  /** Open the request sheet. */
  sheet(ask: WsAsk): void;
  /** Open the set-aside sheet for a result the agent or a stand-in approved. */
  aside(ask: WsAsideAsk): void;
  /** A recipe's title by its id (from what the page has read), else its id in words. */
  recipeTitle(id: string | null): string;
  /** One tab stop each row (`data-rove`) of a container, its items by the arrow keys. */
  rove(container: HTMLElement): void;
  /** A run as the pages name it ("Run 6", '' when not known) and a step by its stage's word. */
  runPlace(run: string | null, step: string | null): { readonly tag: string; readonly stage: string };
  /** Whether Home is off (stopped, or a newer link): nothing is sent then. */
  off(): boolean;
  /** Home's own words for why it is off ("Home stopped at …", "Home restarted. …"), '' while it answers. */
  offWords(): string;
  /** A lean 3D view of the .glb at `src` (Home's model viewer, loaded on first use), or null where the host has none. */
  readonly modelAt: ((src: string) => ReviewView) | null;
  /** A sound played at an address: its waveform and its controls. */
  readonly soundAt: ((src: string) => SoundView) | null;
  /** Look closer: what a run made over the page (./workshop-look.page.mjs), opened on the item `first`. */
  look(items: readonly WsLookItem[], first: string | null): void;
  /** A clip playing with Pause and Play: the approval's player (review-result.page.mjs clipPlayer). */
  clipRect: ClipTiming['clipFrameRect'];
  playClip(clip: ClipData, src: string, draw: Parameters<ClipPlayerFn>[4], hold?: { still: boolean }): ClipPlaying;
  /** Start a request in the composer, optionally seeded with a run or a reference. */
  create?: (seed: CreateSeed) => boolean;
}
/** What the request sheet asks: its title, the fields it sends, what it shows of them, and what a new run's inputs are. */
export interface WsAsk {
  readonly title: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly chips?: readonly { readonly label: string; readonly value: string; readonly long?: string }[];
  readonly recipe?: WsShelfRecipe | null;
  /** The recipe of a new run, when the sheet is to find it on the shelf itself. */
  readonly recipeId?: string;
  readonly name?: string | null;
  /** What it keeps and makes again: the run's stages in order, as chips. */
  readonly plan?: readonly WsPlanStage[] | null;
  /** Its one cost word ("free", or "can spend" with the paid mark). */
  readonly cost?: WsCost | null;
  readonly done?: (request: WsRequestView) => void;
  /** New run: the inputs it carries from its run (filled in), and the tag of the run it is asked from. */
  readonly inputs?: Readonly<Record<string, string>>;
  readonly from?: string | null;
  /** New run from a run: the options that run set, carried unless dropped, and where its results go in the game. */
  readonly kept?: readonly WsKeptOption[] | null;
  readonly goes?: readonly WsGoes[] | null;
  /** Whether a session of the agent listens now (else what the page read last). */
  readonly listening?: boolean | null;
  /** The picks that wait for the owner in what it makes again, where no preset says it. */
  readonly picks?: number | null;
  /** The paid services it can use, where no preset names them. */
  readonly services?: readonly string[] | null;
  /**
   * A redo from the run's first step: its brief, editable. Changed, the sheet asks for the run's new run with it instead
   * (L.briefAsk: `newRun`, the input that holds it, the thing's name).
   */
  readonly brief?: { readonly newRun: NonNullable<WsDock['newRun']>; readonly input: string; readonly name: string | null } | null;
}
/** An option a run set, as a new run of it carries it: `<step>.<option>`, its label, its value as text. */
export interface WsKeptOption { readonly key: string; readonly label: string; readonly value: string }
/** Where a result of a new run goes in the game, and whether a file is there now (approved, it is replaced). */
export interface WsGoes { readonly result: string; readonly path: string; readonly replaces: boolean }
/** What the set-aside sheet sets aside: its title, the run and the result. */
export interface WsAsideAsk {
  readonly title: string; readonly run: string; readonly result: string;
  /** The form it sends in place of `workshop-set-aside` (a waiting result's approval form), the reason added. */
  readonly fields?: Readonly<Record<string, string>>;
  /** Told when it was recorded, or refused (with the sentence). */
  readonly done?: () => void;
  readonly refused?: (error: string) => void;
}
export interface WsDockApi {
  choices(q: WsRequestView): HTMLElement | null;
  stepTools(thing: WsThing, data: WsDockAnswer, step: WsDock['steps'][number], timing?: (() => void) | null): HTMLElement;
  /** A request opened in the dock's place: what it asks, its state, the agent's last words, Take back. */
  request(box: HTMLElement, q: WsRequestView, listening: boolean, close: () => void): void;
  sheet(ask: WsAsk): void;
  aside(ask: WsAsideAsk): void;
  /** A field of the request sheet: its row with its control, filled with `pre`, its control's id `id`. */
  field(f: WsSheetField, pre: string, id: string): HTMLElement;
}
export type WsDockFn = (X: WsContext) => WsDockApi;
/** The Workshop's modules, as Home's script carries them (source text each). */
export interface WorkshopParts { readonly view: WorkshopViewFn; readonly logic: WorkshopLogicFn; readonly dock: WsDockFn; readonly runs: WsRunsFn; readonly runsLogic: WsRunsLogicFn;
  /** The closer look, and the art viewer and colour kit it shows a picture with. */
  readonly look: WsLookFn; readonly artViewer: ArtViewerFn; readonly colourKit: ColourKitFn;
  /** The clip player and its timing (review-result.page.mjs), as the approval plays a clip. */
  readonly clip: ClipTiming & { readonly clipPlayer: ClipPlayerFn };
  /** The bench (bench.page.mjs), its logic and its panel (bench-panel.page.mjs). */
  readonly bench: BenchViewFn; readonly benchLogic: BenchLogicFn; readonly benchPanel: (C: BenchPanelCtx, notesPanel: NotesPanelFn, stepTools: WsDockApi['stepTools']) => BenchPanelApi;
  /** The notes panel (notes-panel.page.mjs) the bench and the create screen draw their panels with. */
  readonly notesPanel: NotesPanelFn;
  /** The create screen on the bench's grid (bench-create.page.mjs) and its logic. */
  readonly benchCreate: CreateViewFn; readonly createLogic: CreateLogicFn }
/** What Home gives the Workshop: its root, the token, the game's title and mark, Home's off state, Home's place switch. */
export interface WorkshopHost {
  /** `mark(suffix)`: a copy of the game's mark, its ids ending in `suffix` (each copy its own). */
  readonly root: HTMLElement; readonly token: string; readonly title: () => string; readonly mark: (suffix?: string) => Node | null;
  readonly off: () => string; readonly go: (to: string) => void;
  /** Told what waits on the owner whenever the Workshop asks for the Library. */
  readonly onCount?: (n: number) => void;
  readonly onLibrary?: (data: WsLibraryAnswer) => void;
  readonly cover?: import('./object-workshop.page.mjs').ObjectWorkshopApi['cover'];
  readonly artGuide?: (excluded: Set<string>, remember: () => void) => Promise<import('./object-workshop.page.mjs').ArtGuide>;
  /** How often it asks for news while it shows (Home's pace). */
  readonly pollMs?: number;
  /** A lean 3D view of the .glb at `src`: three.js loads when the first is made. */
  readonly modelAt?: (src: string) => ReviewView;
  /** The reviews' sound view, lean. */
  readonly soundAt?: (src: string) => SoundView;
  /** The note kit the bench writes a note with (null where Home has none). */
  readonly note?: BenchNote | null;
}
/** The Workshop as Home holds it. */
export interface WorkshopApi {
  /** Show a place of the Workshop (the path after `/workshop`); false when it has nothing to show there. */
  open(path: string): boolean;
  close(): void;
  isOpen(): boolean;
  /** Where a review's address opens in the screen the owner chose: a recipe run's pick or approval on the bench (New), else null. */
  benchOf(review: string): string | null;
  /** What waits on the owner (the header link's count). */
  waiting(): number;
  /** Ask for news now. */
  poll(): Promise<void>;
  hooks(): { readonly place: () => string; readonly drawn: () => number };
}
export type WorkshopViewFn = (K: ReviewKit, parts: WorkshopParts, host: WorkshopHost) => WorkshopApi;
/** The Workshop's shell (see the comment at the top of workshop.page.mjs). */
export declare const workshopView: WorkshopViewFn;
