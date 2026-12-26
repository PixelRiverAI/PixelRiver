// Types for workshop-logic.page.mjs (the Workshop's pure logic, whose text ships into the page). Imports only page-safe
// files.
import type { WsCell, WsCheck, WsFailed, WsLane, WsLine, WsMeasured, WsMini, WsRequestView, WsStanding, WsTake, WsThing } from './workshop.page.mjs';
import type { WsApprovalRule, WsDock, WsFailed as WsFailedOn, WsReview, WsWait } from './workshop.page.mjs';
import type { WsShelfHere, WsShelfPreset, WsShelfRecipe, WsShelfService, WsShelfStage, WsShelfStep, WsShelfWay } from './workshop.page.mjs';

/** Who does a step here: a word, a glyph, a tone (you, check, recipe, paid, agent, pr, none), whether it can spend. */
export interface WsDoer { readonly word: string; readonly icon: string; readonly tone: string; readonly paid: boolean }
/** A stage on a recipe's card: its first step's doer, its other steps' glyphs, how many ways, optional, off, paid, a candidate. */
export interface WsStageWho extends WsDoer {
  readonly others: readonly { readonly icon: string; readonly word: string }[];
  readonly ways: number; readonly optional: boolean; readonly off: boolean; readonly candidate: boolean;
}
/** A link of what a recipe made here: which, its words, its address, its tip. */
export interface WsHereLink { readonly kind: 'things' | 'yours' | 'asked'; readonly words: string; readonly href: string; readonly long: string }

/**
 * A run's decision as its dock offers it (decisionOf): the review, its state, where it is decided, the steps whose panel
 * shows it and the one the dock opens on, a failed check, what was chosen once recorded, the actions in order, the status
 * it says and the Approve words.
 */
export interface WsDecision {
  readonly id: string; readonly kind: 'pick' | 'approval'; readonly wait: WsWait | null; readonly data: WsReview | null;
  /** It waits on the owner now (the dock's reviews name it). */
  readonly open: boolean;
  readonly state: 'wait' | 'sent' | 'done' | 'ended' | 'blind';
  readonly place: 'dock' | 'page';
  readonly at: readonly string[]; readonly home: string | null;
  readonly failed: boolean; readonly failedOn: WsFailedOn | null;
  /** A fork at the step that made a result whose check failed, where the store would take one. */
  readonly redo: { readonly step: string; readonly stage: string } | null;
  readonly chosen: string | null;
  readonly actions: readonly ('pick' | 'redo' | 'approve' | 'aside' | 'page')[];
  readonly status: { readonly mark: string; readonly tone: string; readonly words: string; readonly long: string } | null;
  readonly approve: string;
}

/** A step as stepAsks reads it: its kind, whether it was made, its takes, whether it was kept from another run, what the store would take. */
export interface WsAskStep {
  readonly kind: string | null; readonly made: boolean; readonly takes: number; readonly kept: boolean;
  readonly can?: { readonly reroll: boolean; readonly fork: boolean };
}
/** A request a step offers: which (More takes, Redo, Pick another), the request's kind and the button's words. */
export interface WsStepAsk { readonly ask: 'more' | 'redo' | 'another'; readonly kind: 'reroll' | 'fork'; readonly words: string }
/** A stage of a request's plan: made again or kept, and whether what it makes again can spend. */
export interface WsPlanStage { readonly stage: string; readonly name: string; readonly again: boolean; readonly paid: boolean }
/** A cost word: the paid mark or not, its words, the long form. */
export interface WsCost { readonly paid: boolean; readonly words: string; readonly long: string }

/** A state in words: its mark, its tone (a colour family: acc, warn, info, rej or none), at most three words, the long form. */
export interface WsWords { readonly mark: string; readonly tone: string; readonly words: string; readonly long: string }
/** A lane of the river as laid out: its key (its run, or `q<n>` for a request not carried out), its depth, first own column, the lane its entry drops from, its slot. */
export interface WsRiverLane { key: string; run: string | null; n: number | null; request: WsRequestView | null; first: number; depth: number; from: string | null; slot: number; parentRun: string | null }
/** A thing's river on its grid. */
export interface WsRiverModel {
  readonly stages: readonly string[]; readonly S: number; readonly lanes: readonly WsRiverLane[]; readonly colSlots: readonly number[];
  row(i: number): number; col(c: number): number; readonly standCol: number; readonly gameCol: number;
}
/** A piece of the runs' tree in a row's gutter: the trunk's level (its parent's depth) and whether it leads only to requests. */
export interface WsTreePiece { readonly level: number; readonly asked: boolean }
/**
 * What a column of the river holds, for its width: its widest cell in thumbnails (under one: a mark) and the px of frame
 * beside them, its head's name and longest caption (px), its left padding, the pictures it holds (its share of the room
 * left), and whether it is a stage's.
 */
export interface WsColumnNeeds { readonly units: number; readonly extra?: number; readonly label: number; readonly caption?: number; readonly pad: number; readonly grow?: number; readonly stage?: boolean }
/** A small river drawn: its size, each lane's path and end dot, the stream and the game's dot. */
export interface WsMiniModel {
  readonly W: number; readonly H: number;
  readonly lanes: readonly { readonly d: string; readonly dot: { readonly x: number; readonly y: number; readonly tone: string } | null }[];
  readonly stream: string | null; readonly game: { readonly x: number; readonly y: number } | null;
}
/** A request's cost as the sheet says it: the paid mark or not, its words ("free", the services, or none beside the mark), the long form. */
export interface WsCostMark { readonly paid: boolean; readonly words: string; readonly long: string }
/** A part of the sheet's "This run" line: what it is, its glyph, a few words, the long form. */
export interface WsRunAsk { readonly key: 'takes' | 'picks' | 'approval'; readonly icon: string; readonly words: string; readonly long: string }
/** A field of the request sheet, from a recipe input (sheetFields). */
export interface WsSheetField {
  readonly name: string;
  readonly control: 'brief' | 'text' | 'number' | 'size' | 'list' | 'toggles' | 'chips' | 'chat';
  readonly label: string; readonly unit: string; readonly range: string; readonly min: number | null; readonly max: number | null; readonly placeholder: string;
  readonly required: boolean; readonly optional: boolean;
  /** The values its chips or toggles offer. */
  readonly values: readonly string[];
  /** Its quick values: the value the field takes, the text its button shows, the word beside it. */
  readonly picks: readonly { readonly value: string; readonly text: string; readonly word: string }[];
  /** Its hover hint (at most eight words) and the input's sentence, for its tip. */
  readonly hint: string; readonly long: string;
  /** Its group, and whether it folds behind More. */
  readonly group: 'subject' | 'size' | 'look';
  readonly more: boolean;
}
/** A group of the request sheet: its id, its one-word heading, its fields (required first) and the files given in chat. */
export interface WsSheetGroup { readonly id: 'subject' | 'size' | 'look'; readonly label: string; readonly fields: readonly WsSheetField[]; readonly chat: readonly WsSheetField[] }
/** A new run's sheet from its recipe's inputs: the groups in order (only those with something in them), and what More holds. */
export interface WsSheetModel { readonly groups: readonly WsSheetGroup[]; readonly more: readonly WsSheetField[] }
/** A service a way uses, as the sheet's cost line shows it: its name, a ready dot's state, the long form. */
export interface WsWayService { readonly name: string; readonly state: 'ready' | 'missing' | 'unchecked'; readonly long: string }
/** The Workshop's logic (what workshopLogic returns). */
export interface WorkshopLogic {
  /** The shelf's order: used here first (newest run first), then fewest stages, then title. */
  shelfOrder<T extends Pick<WsShelfRecipe, 'id' | 'title' | 'stages' | 'here'>>(recipes: readonly T[]): T[];
  /** Who does a step here. */
  doerOf(step: WsShelfStep): WsDoer;
  /** A stage as its card's button shows it. */
  stageWho(stage: WsShelfStage): WsStageWho;
  readonly STAGE_TIPS: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** A stage's tip in at most eight words. */
  stageTip(recipe: string, stage: WsShelfStage, titles?: Readonly<Record<string, string>>): string;
  readonly PRESET_TIPS: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** A preset's tip in at most eight words, with what it costs. */
  presetTip(recipe: string, preset: Pick<WsShelfPreset, 'name' | 'summary' | 'paid'>): string;
  /** What a recipe makes, in at most six words. */
  makesWords(recipe: { readonly id: string; readonly makes?: unknown }): string;
  /** A service's state in two or three words and its tip (the setup command on a line of its own). */
  serviceWords(u: WsShelfService): { readonly need: string; readonly long: string };
  /** A way's readiness in one or two words. */
  wayNeed(w: Pick<WsShelfWay, 'ready' | 'fix'>): string;
  /** The links of what a recipe made here (none when it was never run or asked for here). */
  hereLinks(id: string, here: WsShelfHere): WsHereLink[];
  /** A step's line in a stage's detail. */
  stepLine(step: Pick<WsShelfStep, 'title' | 'type'>): string;
  /** An option's value as a chip says it. */
  optionValue(v: unknown): string;
  /** The review a run's dock answers in place: what waits on the owner, else what they answered and the agent has not folded. */
  reviewOf(dock: WsDock | null): string | null;
  /** Whether a decision is kept on its own page (a 3D model, a bake-off's blind result, a clip, a result that is no picture). */
  keptOnPage(kind: 'pick' | 'approval', data: WsReview | null, wait: WsWait | null): boolean;
  /** Whether a lane's wait on the owner is kept on its own page, from what the river has (a mesh take). */
  laneOnPage(lane: WsLane | null): boolean;
  /** A run's decision as its dock offers it; null where it waits on none of the owner's. */
  decisionOf(dock: WsDock, review: WsReview | null, sent?: string | null, id?: string | null): WsDecision | null;
  readonly STAND: Readonly<Record<string, WsWords>>;
  readonly WAIT_WORDS: Readonly<Record<string, Readonly<Record<string, WsWords>>>>;
  readonly REQUEST_WORDS: Readonly<Record<string, { readonly tone: string; readonly words: string; readonly long: string }>>;
  readonly KIND_WORDS: Readonly<Record<string, string>>;
  /** A request's lane, named by what was asked ("Redo asked"). */
  askedWords(kind: string): string;
  /** The requests a step offers in its run's dock, in order: its kind, what it asks and its words. */
  stepAsks(step: WsAskStep, o: { readonly name: string; readonly evidence?: boolean; readonly changes?: number; readonly from?: string | null }): WsStepAsk[];
  /** Where a redo from a step starts: there, or the earliest step before it that a changed input is run on (each input's start). */
  redoStart(steps: readonly { readonly id: string }[], at: string, starts: readonly (string | null | undefined)[]): string;
  /** The picks a request makes again that will wait for the owner (not one this run made without asking: one take). */
  picksWaiting(steps: readonly { readonly id: string; readonly kind: string | null; readonly state: string; readonly alone?: boolean }[], remake: readonly string[]): number;
  /** The steps a request makes again by step order: `from` and every step after it (all of them for none). */
  remakeFrom(steps: readonly { readonly id: string }[], from: string | null): string[];
  /** What a request keeps and makes again: the run's stages in order, each made again or kept, and whether it can spend. */
  planStages(steps: readonly { readonly id: string; readonly stage: string; readonly paid: boolean }[], remake: readonly string[], titles?: Readonly<Record<string, string>>): WsPlanStage[];
  /** The one cost word beside a request: "free", or "can spend" with the accounts named; the long form for its tip. */
  costWords(paid: boolean, accounts: readonly string[] | null): WsCost;
  spendWords(paid: boolean, spent: readonly string[] | null, known: boolean): WsCost;
  /** Who did something: its glyph, the word that names it beside a decision, the long form. */
  readonly WHO: Readonly<Record<string, { readonly icon: string; readonly word: string; readonly long: string }>>;
  /** A decision with its maker ("you picked", "agent approved"; the verb alone for no known maker), the long form apart. */
  byWords(verb: string, by: string | null | undefined): { readonly words: string; readonly long: string };
  readonly MAX_TAKES: number;
  /** Who approves the art in words, by the rule's mode (and `unconfirmed`, `unset`, `unreadable`). */
  readonly RULE_WORDS: Readonly<Record<string, { readonly mark: string; readonly words: string; readonly long: string }>>;
  /** The approval sheet's answers: the mode it sends, its words, who approves the first result and the next ones, its line, its long form. */
  readonly APPROVAL_CHOICES: readonly { readonly mode: string; readonly words: string; readonly marks: readonly ('you' | 'agent' | 'own')[]; readonly line: string; readonly long: string }[];
  /** What each answer does to the art, by mode: who approves the first result and the next ones, one line, the long form. */
  readonly RULE_DOES: Readonly<Record<string, { readonly marks: readonly ('you' | 'agent' | 'own')[]; readonly line: string; readonly long: string }>>;
  /** The top bar's rule in words: a mark, at most three words, the owner's own words, the state of words not agreed yet, the long form; null before the page has read it. */
  ruleWords(rule: WsApprovalRule['rule'] | null | undefined): { readonly mark: string; readonly words: string; readonly own: string | null; readonly state: string | null; readonly long: string } | null;
  /** What the approval sheet opens with: the answer in force (null: none), the owner's words, its mark (`now`, `unagreed`). */
  ruleChosen(rule: WsApprovalRule['rule'] | null | undefined): { readonly mode: string | null; readonly words: string; readonly mark: 'now' | 'unagreed' | null };
  /** Why the approval sheet's Send waits, by key: at most three words and the long form. */
  readonly RULE_SEND_WHY: Readonly<Record<'pick' | 'empty' | 'same' | 'open' | 'unreadable', { readonly words: string; readonly long: string }>>;
  /** Why the approval sheet may not send an answer now (a key of RULE_SEND_WHY), or null when it may. */
  ruleSend(rule: WsApprovalRule['rule'] | null | undefined, mode: string | null, words: string | null, open: boolean): 'pick' | 'empty' | 'same' | 'open' | 'unreadable' | null;
  /** What the approval sheet sends for an answer. */
  approvalFields(mode: string, words: string | null): Record<string, string>;
  standWords(standing: WsStanding | null): WsWords & { readonly by: string | null };
  waitWords(w: { readonly who: string | null; readonly what: string | null }): WsWords;
  requestWords(state: string, listening: boolean): { readonly tone: string; readonly words: string; readonly long: string; readonly idle: boolean };
  /** A request's state, or a reply's, as the note card's status pill (note-kit's `.st s-<cls>`): its class, glyph, one or two words, the long form. */
  readonly REQUEST_PILL: Readonly<Record<string, { readonly cls: string; readonly icon: string; readonly words: string }>>;
  /** Whom a request waits on by its state: the owner, a worker running it, the agent; no one once declined, done or taken back. */
  requestWho(state: string): 'owner' | 'running' | 'agent' | null;
  requestPill(state: string, listening: boolean):{ readonly cls: string; readonly icon: string; readonly words: string; readonly long: string };
  /** What the brief dock sends for the words typed: the run's new run with its brief input changed; else why it cannot (`same`, `empty`, `none`). */
  briefAsk(newRun: Pick<NonNullable<WsDock['newRun']>, 'fields' | 'inputs'> | null | undefined, input: string | null | undefined, words: string, name: string | null): { readonly ok: true; readonly fields: Record<string, string> } | { readonly ok: false; readonly why: 'same' | 'empty' | 'none' };
  readonly REFUSAL_WORDS: Readonly<Record<string, string>>;
  codeWords(code: string | null): string;
  dur(sec: number): string;
  cap(word: string | null): string;
  /** A stage as a page names it: the title its recipe gives it (by stage word), else its word as a heading. */
  stageName(word: string, titles: Readonly<Record<string, string>> | null | undefined): string;
  readonly MEASURE_WORDS: Readonly<Record<string, string>>;
  measureWords(name: string): string;
  readonly OPTION_WORDS: Readonly<Record<string, Readonly<Record<string, string>>>>;
  optionWords(stepType: string | null, option: string): string;
  titleHead(title: string | null, id?: string): string;
  failWords(failed: WsFailed | string | null, withLimit: boolean): string;
  readonly FAIL_WORDS: Readonly<Record<string, string>>;
  failMeasureWords(name: string): string;
  limitWords(measure: string, v: unknown): string;
  measuresFrom(measured: unknown, asked: unknown): { measure: string; limit: string | number }[];
  continueFields(t: Pick<WsTake, 'holder' | 'step' | 'attempt' | 'index' | 'output'> | null, cont: { readonly step: string; readonly input: string } | null): Record<string, string> | null;
  tipAction(el: { readonly tip: boolean; readonly control: boolean; readonly acts: boolean } | null, press: 'tap' | 'long'): 'tip' | 'act';
  takeBackWords(state: string): string;
  elapsedWords(sec: number, usual: number | null): string;
  when(iso: string | null, now: number): string;
  measuredWords(m: WsMeasured | null): string;
  sizeWords(v: unknown): string;
  /** A size in full, both sides ("16×16"); anything else as sizeWords says it. */
  sizeFull(v: unknown): string;
  valueWords(v: unknown): string;
  clipWords(name: unknown): string;
  /** A value with its unit: "×6", "10%", "100 ms"; a size, a word and "—" as they are. */
  withUnit(v: unknown, unit: string | null | undefined): string;
  /** An option's label on a rail: the recipe's own where it is short, else the option's short name. */
  railLabel(label: string | null | undefined, stepType: string | null, option: string): string;
  changeChip(c: { readonly what: string; readonly name: string; readonly from: string | null; readonly to: string | null; readonly unit?: string | null; readonly hashes?: readonly [string | null, string | null]; readonly words?: { readonly from: string | null; readonly to: string | null } }): { readonly label: string; readonly value: string; readonly long: string };
  /** A measured value with its unit: "18 px", "1.8 m". */
  measureValue(key: string, v: unknown, model: boolean): string;
  /** A check as rows, one a measure: name, value with unit, what was asked, and passed, failed or information. */
  checkRows(check: { readonly outcome: string; readonly measured: Readonly<Record<string, string | number | boolean>>; readonly limits?: Readonly<Record<string, string | number>>; readonly failed?: readonly unknown[] } | null, failed: unknown): readonly { readonly measure: string; readonly label: string; readonly value: string; readonly limit: string; readonly where: string; readonly state: 'ok' | 'no' | 'info' }[];
  /** A failed check in the status line: "Height 18 px", "Touches cell edge · frame 1". */
  failLine(failed: unknown, check: { readonly outcome: string; readonly measured: Readonly<Record<string, string | number | boolean>>; readonly limits?: Readonly<Record<string, string | number>> } | null): string;
  /** A run's row chips: at most two (inputs, then the preset, then options and ways), and how many more. */
  rowChips(changes: readonly { readonly what: string; readonly name: string; readonly from: string | null; readonly to: string | null; readonly unit?: string | null; readonly hashes?: readonly [string | null, string | null]; readonly words?: { readonly from: string | null; readonly to: string | null } }[]): { readonly chips: readonly { readonly label: string; readonly value: string; readonly long: string }[]; readonly more: number; readonly long: string };
  checkWords(check: WsCheck | null, failed?: WsFailed | string | null): { readonly ok: boolean; readonly words: string; readonly long?: string };
  runTag(n: number): string;
  resultFace(lane: WsLane, col: number): WsTake | null;
  placedCrop(placed: WsTake | null, thing: WsTake | null): number;
  riverModel(history: WsThing, asked: readonly WsRequestView[]): WsRiverModel;
  forkSlots(lanes: WsRiverLane[]): Readonly<Record<string, number>>;
  /** The runs' tree in the gutter, one piece per row: the trunk levels through it, the level its elbow hangs from, the level of the trunk it starts. */
  gutterTree(lanes: readonly WsRiverLane[]): { full: WsTreePiece[]; elbow: WsTreePiece | null; stem: WsTreePiece | null }[];
  padOf(slots: number): number;
  dropX(colLeft: number, slot: number): number;
  unitsOf(cell: WsCell | null): number;
  captionOf(cell: WsCell | null): string;
  /** Which captions of a column, lane by lane, the river leaves out: each that says the same as the last one above it. */
  repeatedCaptions(captions: readonly string[]): boolean[];
  /** How wide a mark is in a cell, with its room (px). */
  readonly MARK_W: number;
  fitColumns(o: { readonly cols: readonly WsColumnNeeds[]; readonly avail: number; readonly max?: number; readonly min?: number; readonly unit?: number; readonly floor?: number; readonly oneLine?: boolean }): { readonly T: number; readonly widths: number[]; readonly fits: boolean; readonly tracks: string[] };
  linePath(a: { readonly x: number; readonly y: number }, b: { readonly x: number; readonly y: number }, via: number | null): { readonly d: string; readonly ends: number[][] };
  endKey(end: WsLine['from'] | null): string;
  streamLines(lines: readonly WsLine[]): Set<number>;
  litKeys(lines: readonly WsLine[], key: string): Record<string, number>;
  miniModel(mini: WsMini, W: number): WsMiniModel;
  miniLanes(lanes: WsMini['lanes'], max: number): WsMini['lanes'][number][];
  readonly MINI_LANES: number;
  /** What a take's tile shows: its run's shot or the mesh mark (a mesh), its file tile (no picture), or its picture. */
  readonly PICKS_BY: Readonly<Record<'agent' | 'stand-in' | 'person', string>>;
  kindGlyph(kind: string | null | undefined): string;
  takeKind(t: Pick<WsTake, 'src' | 'output' | 'mesh' | 'measured'>): string;
  tileOf(t: Pick<WsTake, 'src' | 'output' | 'mesh' | 'shot'>): { readonly show: 'shot' | 'mesh' | 'file' | 'picture'; readonly src: string | null };
  /** Whether a step runs an operation not yet proven by a live run (its variant row's `candidate: true`). */
  isCandidate(step: { readonly candidate?: unknown; readonly variants?: unknown } | null): boolean;
  /** The Run sheet's line for defaults that cross the money line: the paid mark or not, at most three words, the tip's sentences; null for none. */
  crossLine(crosses: unknown): { readonly paid: boolean; readonly words: string; readonly long: string } | null;
  /** The candidate mark's word and its long form (the stages it is in); null for none. */
  candidateWords(stages: readonly string[]): { readonly words: string; readonly long: string } | null;
  /** The preset a Run sheet opens on: the one asked for, else the recipe's `default`, else its first; null for none. */
  presetFirst(presets: readonly { readonly name: string; readonly ready?: boolean | null }[], asked: string | null): string | null;
  /** What a run request can cost, by its price: one figure per provider, each step's line for the tip; "free"; null for no price. */
  priceLine(price: unknown, now: number): { readonly paid: boolean; readonly known: boolean; readonly words: string; readonly long: string } | null;
  /** The saved estimate shown on a receipt and its request detail. */
  receiptCost(price: WsRequestView['price'], now: number): { readonly state: string; readonly text: string; readonly paid?: boolean; readonly long?: string };
  /** A service step's job at the provider as its row says it (running, kept, expired, unclear); null where there is nothing to tell. */
  jobWords(job: unknown, state: string, now: number, held: boolean): { readonly state: 'running' | 'waiting' | 'kept' | 'expired' | 'unclear'; readonly tone: string; readonly icon: string; readonly words: string; readonly long: string } | null;
  /** A recipe's presets in the order its card and a sheet's chips show them: `default`, those that spend nothing, those that can. */
  presetOrder<P extends { readonly name: string; readonly paid?: unknown }>(presets: readonly P[]): P[];
  /** What a request can spend as the sheet and its toast say it: "free", or the paid mark with the services named. */
  costMark(paid: boolean, services: readonly unknown[] | null | undefined): WsCostMark;
  /**
   * What a way or a recipe costs by the shelf's `cost` (the dry run's reckoning): "free" only where nothing can spend; the
   * paid mark and the services where a step makes a paid call; "Agent's own tool" (`own`), the paid mark kept where a key
   * would make it a paid call; null for none.
   */
  wayCost(cost: unknown): (WsCostMark & { readonly state: 'free' | 'own-tool' | 'can-spend'; readonly own: boolean; readonly names: readonly string[] }) | null;
  readonly COST_WORDS: Readonly<Record<'free' | 'own-tool' | 'can-spend', string>>;
  /** The toast after a request is sent ("Asked · free", "Asked · Meshy" with the paid mark), the long form for a screen reader. */
  askedToast(cost: WsCostMark | null | undefined): { readonly text: string; readonly icon: string; readonly long: string };
  /** The sheet's "This run" line: the takes it makes, the picks that wait for the owner, who approves its result by the rule. */
  runAsks(o: { readonly takes?: number | null; readonly picks?: number | null; readonly rule?: WsApprovalRule['rule'] | null }): WsRunAsk[];
  /** A list's text as the store takes it: each item trimmed, empty ones dropped, joined by commas. */
  listText(v: string | null | undefined): string;
  /** A new run's fields from its recipe's inputs, each drawn as what it is, in their groups; what More holds. */
  sheetFields(inputs: readonly unknown[] | null | undefined): WsSheetModel;
  /** A way's readiness as one dot (its services: all ready, one missing, else not checked) and each service it uses. */
  wayReady(uses: readonly unknown[] | null | undefined): { readonly state: 'ready' | 'missing' | 'unchecked'; readonly services: WsWayService[] };
  /** Where a new run goes in the game, as the cost line says it in at most three words, the paths in its tip; null for nowhere yet. */
  goesWords(goes: readonly unknown[] | null | undefined): { readonly words: string; readonly long: string; readonly replaces: boolean } | null;
}
export type WorkshopLogicFn = () => WorkshopLogic;
/** The Workshop's logic, as a function whose text alone is all the page needs. */
export declare const workshopLogic: WorkshopLogicFn;
