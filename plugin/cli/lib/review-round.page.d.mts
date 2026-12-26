// Types for review-round.page.mjs (the round's view, whose text ships into the page as the round kind's render) and
// the round's data as that view reads it. Imports only page-safe files: a .mts import would drag Node code into the
// page check, so review-round.mts pins RoundData to what its roundData gives.
import type { NoteView } from './note-kit.page.mjs';
import type { ReviewKindView, ReviewShellParts } from './review-page.page.mjs';

/** A check or an X on an item, as looks.json holds it and the page saves it (keep: what an X'd item still keeps). */
export interface RoundLook { readonly mark: string | null; readonly keep: readonly string[]; readonly at: string }
/** A round of the review: its number, when it began, what it is of and its items' numbers. */
export interface RoundEntry { readonly r: number; readonly at: string | null; readonly scope: string | null; readonly images: readonly number[] }
/** A moving item's frames and clips, as the page plays them (a sheet's grid, an atlas's rects, a sequence's base). */
export interface RoundAnim {
  readonly type: string; readonly frames: number; readonly fps: number; readonly w: number | null; readonly h: number | null;
  readonly cols?: number; readonly rows?: number; readonly rects?: readonly unknown[]; readonly clips?: readonly unknown[]; readonly base?: number;
}
/** An item as the page shows it: its kind and what that kind needs (frames and clips, length, lines, colours). */
export interface RoundItem {
  readonly n: number; readonly round: number | null; readonly kind: string; readonly state: string | null; readonly title: string | null;
  readonly w: number | null; readonly h: number | null; readonly file: string; readonly bytes: number | null;
  readonly anim?: RoundAnim; readonly duration?: number; readonly lines?: number; readonly palette?: readonly unknown[];
}
/** The agent's summary of a round. */
export interface RoundSummary { readonly r: number; readonly text: string; readonly at: string | null }
/** The review as the page gets it (review-round.mts roundData; see ./review-page.mts `data`). */
export interface RoundData {
  readonly tags: readonly (readonly string[])[];
  readonly keep: readonly (readonly string[])[];
  readonly ink: { readonly change: string; readonly keep: string; readonly onKeep: string; readonly edge: string };
  readonly grounds: { readonly light: readonly string[]; readonly dark: readonly string[] };
  readonly limits: { readonly text: number; readonly name: number; readonly items: number; readonly penPoints: number; readonly sendNote: number };
  readonly base: { readonly note: number; readonly item: number };
  readonly where: string;
  /** No round yet: how many pictures the agent has made so far. */
  readonly making: { readonly have: number } | null;
  readonly session: string | null;
  readonly identity: string | null;
  readonly scope: string | null;
  readonly rounds: readonly RoundEntry[];
  readonly images: readonly RoundItem[];
  readonly looks: Readonly<Record<string, RoundLook>>;
  /** The sends' numbers, oldest first. */
  readonly sends: readonly number[];
  readonly legacy: { readonly count: number; readonly overalls: number; readonly through: number } | null;
  readonly sentAt: string | null;
  /** What the last send sent: each note's revision and each look's key. */
  readonly lastSend: { readonly at: string; readonly round?: number; readonly request?: string; readonly notes: Readonly<Record<string, number>> | null; readonly looks: Readonly<Record<string, string>> | null } | null;
  readonly summaries: readonly RoundSummary[];
  readonly notes: readonly NoteView[];
  readonly locked: string | null;
  readonly ended: boolean;
  readonly target: string | null;
}

/**
 * The round's part of the review page: the verdict buttons and the keep-chips of an X, the marks on the strip, the
 * agent's summary on top of the panel, Send round and its sheet. Browser code, sent as source text; `X` is the
 * shell's parts (./review-page.mts).
 */
export declare const roundView: (X: ReviewShellParts<RoundData>, uses: { stamp: typeof roundStamp }) => ReviewKindView<RoundData>;

export declare const roundStamp: (
  session: string | null, round: unknown, lastSend: number | undefined,
  looks: Readonly<Record<string, { readonly at: unknown; readonly mark: unknown; readonly keep: unknown }>>,
  notes: readonly { readonly n: unknown; readonly rev?: unknown }[],
  identity: string | null,
) => string;
