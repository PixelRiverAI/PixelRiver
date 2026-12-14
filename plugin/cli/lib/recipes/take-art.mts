// A painted take's art measure, read back. When a step paints pictures that a sprite.clean step of the same run cleans
// later (directly or through a pick), each PNG take is measured as that clean would read it when it is painted
// (measureTakes, executors/sprite-clean.mts: its pixel grid, its size in art pixels, and whether the clean makes the size
// asked of it, as is, placed, fitted by whole art pixels or resampled), and kept in the attempt's details (`art`, one per
// take, by output and index); a take with nothing painted is kept as a miss (`nothing-painted`) whatever reads it. artOf reads a take's measure back, from its attempt or from the record a fork's reused step
// carries, so `recipe status`, the pick's hand-over and the Workshop show each take with its measure.
import type { TakeArt } from '../commands/sprite.mts';
import { isRecord } from '../guards.mts';
import type { RunModel, Take } from './takes.mts';

export type { TakeArt } from '../commands/sprite.mts';
/** A take's measure as the attempt's details keep it: its output and index (null for a single take) beside the measure. */
export type TakeArtEntry = TakeArt & { output: string; index: number | null };

const pair = (v: unknown): [number, number] | null => (Array.isArray(v) && v.length === 2 && Number.isInteger(v[0]) && Number.isInteger(v[1]) ? [Number(v[0]), Number(v[1])] : null);
const HOWS: ReadonlyArray<TakeArt['how']> = ['as-is', 'placed', 'fitted', 'resampled'];

/** One kept entry read back (it is the run's log, so it is checked field by field), or null. */
function entryOf(v: unknown): TakeArtEntry | null {
  if (!isRecord(v) || typeof v.ok !== 'boolean' || typeof v.grid !== 'boolean' || typeof v.text !== 'string' || typeof v.output !== 'string') return null;
  const how = HOWS.find((h) => h === v.how) ?? null;
  const index = Number.isInteger(v.index) ? Number(v.index) : null;
  return { ok: v.ok, grid: v.grid, art: pair(v.art), size: pair(v.size), how, code: typeof v.code === 'string' ? v.code : null, text: v.text, ...(v.reader === 'frames' ? { reader: 'frames' as const } : {}), output: v.output, index };
}

/** A take's art measure, from its attempt's details (or the record a fork's reused step keeps of it), or null. */
export function artOf(model: RunModel, take: Take): TakeArt | null {
  const s = model.steps.get(take.step);
  if (!s) return null;
  const records = s.reused?.records;
  const record = take.run === null ? null : (Array.isArray(records) ? records : []).find((r) => isRecord(r) && r.attempt === take.attempt);
  const details = take.run === null ? s.attempts.find((a) => a.attempt === take.attempt)?.finished?.details : isRecord(record) ? record.details : null;
  const list = isRecord(details) && Array.isArray(details.art) ? details.art : [];
  for (const v of list) {
    const e = entryOf(v);
    // a list of one is numbered 1 by the store, and kept with no index
    if (e && e.output === take.output && (e.index ?? 1) === (take.index ?? 1)) return { ok: e.ok, grid: e.grid, art: e.art, size: e.size, how: e.how, code: e.code, text: e.text, ...(e.reader ? { reader: e.reader } : {}) };
  }
  return null;
}
