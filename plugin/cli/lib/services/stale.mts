// The stale record: what `pixelriver services check` found out about a card, kept in `$PIXELRIVER_HOME/stale.json` as
// `{ "<id>": { reason, at, contentHash, refs? } }` (`refs`: the probes that failed, so only a run in which they all ran
// and passed clears the record). It is NOT written into card files (a seed card is never copied or
// edited, and a card's own `notes` mean nothing here). `contentHash` ties a record to the exact card that was
// probed (`cardContentHash`: every field), so a plugin update to a seed card, or any edit to a user or project
// card, makes the record stop applying by itself. Status reads a record only for a card whose current hash
// equals the recorded one. Known limitation: two `services check` runs at once can lose one's update (no lock);
// the next check writes it again.
import { readFileSync } from 'node:fs';
import { isRecord } from '../guards.mts';
import { ID_RE, cardContentHash } from './cards.mts';
import { homePaths } from './home.mts';
import { writeJsonAtomic } from './ledger.mts';

const HASH_RE = /^[0-9a-f]{64}$/;
/** Longest reason that is kept. */
export const MAX_STALE_REASON = 500;
/** Most failed-probe names kept in a record, and the longest one. */
const MAX_REFS = 40;
const MAX_REF_CHARS = 80;

/**
 * The records in `<home>/stale.json` that are well formed (a missing, unreadable or malformed file is "no
 * records": a lost record only means a card is no longer shown as stale).
 */
export function readStale(home: string): Record<string, { reason: string; at: string; contentHash: string; refs?: string[] }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(homePaths(home).staleFile, 'utf8'));
  } catch {
    return {};
  }
  const out: ReturnType<typeof readStale> = {};
  if (!isRecord(parsed)) return out;
  for (const [id, rec] of Object.entries(parsed)) {
    if (!ID_RE.test(id) || !isRecord(rec)) continue;
    if (typeof rec.reason !== 'string' || rec.reason === '' || typeof rec.at !== 'string' || typeof rec.contentHash !== 'string' || !HASH_RE.test(rec.contentHash)) continue;
    const refs = Array.isArray(rec.refs) && rec.refs.length <= MAX_REFS && rec.refs.every((r: unknown): r is string => typeof r === 'string' && r !== '' && r.length <= MAX_REF_CHARS) ? rec.refs : undefined;
    out[id] = { reason: rec.reason.slice(0, MAX_STALE_REASON), at: rec.at, contentHash: rec.contentHash, ...(refs ? { refs } : {}) };
  }
  return out;
}

/**
 * The record that applies to this card as it is now, or null: one for its id whose `contentHash` equals the card's
 * current `cardContentHash`.
 */
export function staleMarkFor(records: Record<string, { reason: string; at: string; contentHash: string }>, card: Record<string, any>): { reason: string; at: string } | null {
  if (!isRecord(card) || typeof card.id !== 'string' || !Object.hasOwn(records, card.id)) return null;
  const rec = records[card.id];
  const hash = cardContentHash(card);
  return hash !== null && rec.contentHash === hash ? { reason: rec.reason, at: rec.at } : null;
}

/**
 * What the agent does about a stale card: write the refreshed card from the vendor's current docs and add it.
 * A seed card is replaced by a new user-layer card; replacing a user or project card needs `--force`.
 * @param card a card or a check row (anything with a `layer`)
 */
export function refreshAdvice(card: { layer?: string }) {
  const suffix = card?.layer === 'project' ? ' --scope project --force' : card?.layer === 'user' ? ' --force' : '';
  return `refresh the card from the vendor's current docs (pixelriver services schema shows the format), then run: pixelriver services add <card.json>${suffix}`;
}

/**
 * Record (or replace) the stale mark of a card as it is now. Written atomically. `refs` names the probes that failed
 * (`docs.llmsTxt`, `auth.check`, ...); a later check clears the record only when all of them ran and passed.
 */
export function recordStale(home: string, card: Parameters<typeof cardContentHash>[0], { reason, at, refs }: { reason: unknown; at: string; refs?: unknown }) {
  const hash = cardContentHash(card);
  if (hash === null || typeof card?.id !== 'string' || !ID_RE.test(card.id)) throw new Error('recordStale: the card cannot be hashed');
  writeJsonAtomic(homePaths(home).staleFile, { ...readStale(home), [card.id]: { reason: String(reason).slice(0, MAX_STALE_REASON), at, contentHash: hash, ...(Array.isArray(refs) && refs.length ? { refs: refs.slice(0, MAX_REFS).map((r) => String(r).slice(0, MAX_REF_CHARS)) } : {}) } });
}

/** Remove the record of an id (whatever card it was found on). Returns whether there was one. */
export function clearStale(home: string, id: string) {
  const records = readStale(home);
  if (!Object.hasOwn(records, id)) return false;
  delete records[id];
  writeJsonAtomic(homePaths(home).staleFile, records);
  return true;
}
