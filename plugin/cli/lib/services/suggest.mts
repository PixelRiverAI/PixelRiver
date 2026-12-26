// `pixelriver services suggest`: rank the capabilities that could make what a game needs. It works on the rows
// `servicesStatus` returns (so it knows nothing about any product), never drops a row that matches the need
// (the free options are always there), and says in plain words why each row sits where it does, what its
// license means for a commercial game, and what it costs. The agent's own code-made work (the approved `agent`
// card) is offered for the asset families its card lists; for any other need the result carries a note instead.
//
// Ranking, best first. Need fit dominates: a row that names more of the needs always outranks one
// that names fewer. Trait fit comes next: among equal need fit more matched traits outrank fewer (at most
// MAX_TRAITS count, so every trait together weighs less than one need) and a matched trait also outweighs any
// difference in state and license. Availability and license fit are then plain additions to the score:
//   - needs:    NEED_WEIGHT for each need the capability's `kind` or `provides` names;
//   - traits:   TRAIT_WEIGHT for each requested trait the capability's `traits` or `provides` names
//               (`any` is a wildcard on cards and never counts as a match);
//   - state:    AVAILABILITY[state] (ready 3 … stale 0.1; a state this module does not know weighs 0);
//   - license:  commercial true +1, `conditional` +0.3, unknown 0, false −1.
import { findCapability } from './cards.mts';
import { isRecord } from '../guards.mts';
import { rowLicense } from './detect.mts';
import type { Row } from './detect.mts';

/** The pseudo-provider for the agent's own procedural and code-made work (a seed card, `agent.json`). */
export const AGENT_PROVIDER = 'agent';
export const MAX_TRAITS = 16;
export const TRAIT_WEIGHT = 10;
/** More than MAX_TRAITS * TRAIT_WEIGHT plus the best state and license (3 + 1), so one need outweighs any amount of the rest. */
export const NEED_WEIGHT = 1000;
/**
 * How much a row's state is worth. The usable states come first (`unverified` is usable, just a notch below
 * `ready`); states that need the user to act sit near 1, and the order within them follows how little is
 * missing: a stopped server before a missing install, a rejected key or a stale card last.
 */
export const AVAILABILITY = Object.freeze({
  ready: 3,
  unverified: 2.6,
  free: 2.5,
  'needs-key': 1,
  'needs-login': 1,
  'logged-out': 1,
  'not-running': 0.7,
  'not-installed': 0.5,
  'invalid-key': 0.2,
  stale: 0.1,
  unreviewed: 0.1,
});
const LICENSE_FIT = Object.freeze({ true: 1, conditional: 0.3, false: -1 });

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const round2 = (n: number) => Math.round(n * 100) / 100;
const norm = (s: unknown) => String(s).trim().toLowerCase();
/** Distinct, trimmed, lower-cased non-empty strings of a list. */
const tokens = (list: unknown) => [...new Set((Array.isArray(list) ? list : []).filter(isText).map(norm))];

const availability = (state: string) => (Object.hasOwn(AVAILABILITY, state) ? AVAILABILITY[state as keyof typeof AVAILABILITY] : 0);
const licenseFit = (commercial: unknown) => (commercial === true ? LICENSE_FIT.true : commercial === 'conditional' ? LICENSE_FIT.conditional : commercial === false ? LICENSE_FIT.false : 0);

type Fit = { needs: string[]; traits: string[] };
type Scored = Pick<Row, 'provider' | 'capability'> & { score: number };

/** What a row matches: the needs its kind or provides name, the requested traits its traits or provides name. */
function fitOf(row: Row, needs: string[], traits: string[]): Fit {
  const kind = norm(row.kind ?? '');
  const provides = tokens(row.provides);
  const tags = new Set([...provides, ...tokens(row.traits)]);
  return {
    needs: needs.filter((n) => n === kind || provides.includes(n)),
    traits: traits.filter((t) => t !== 'any' && tags.has(t)),
  };
}

// ----------------------------------------------------------------------------------------------- notes

const withHow = (text: string, row: Row) => (isText(row.how) ? `${text} (${row.how})` : text);
const AVAILABLE_PHRASE: Record<string, (row: Row) => string> = {
  ready: () => 'ready to use now',
  free: () => 'free: nothing to set up',
  unverified: () => 'probably usable, not verified',
  'needs-key': (row) => withHow(row.keyIssue ? 'check the connection' : 'needs a key', row),
  'needs-login': (row) => withHow('needs a login', row),
  'logged-out': (row) => withHow('installed but logged out', row),
  'not-running': (row) => withHow('not running', row),
  'invalid-key': (row) => withHow('its key was rejected', row),
  'not-installed': (row) => withHow('not installed', row),
  unreviewed: (row) => withHow('card not approved yet', row),
  stale: (row) => withHow('card out of date', row),
};
function availabilityPhrase(row: Row) {
  const phrase = Object.hasOwn(AVAILABLE_PHRASE, row.state) ? AVAILABLE_PHRASE[row.state] : null;
  return phrase ? phrase(row) : `state ${String(row.state).slice(0, 40)}`;
}

function licensePhrase(license: { commercial: unknown }) {
  const c = license.commercial;
  if (c === true) return 'commercial use clear';
  if (c === 'conditional') return 'commercial use conditional';
  if (c === false) return 'not cleared for commercial games';
  return 'license unknown';
}

/**
 * The license note of a row: the plan the terms are for, what they say, the credit lines
 * and, whenever commercial use is not plainly allowed, where to check them: "check <source>".
 */
export function licenseNote(license: unknown) {
  const l: Record<string, unknown> = isRecord(license) ? license : {};
  const plan = isText(l.plan) && l.plan !== '*' ? `${l.plan} plan: ` : '';
  const summary = isText(l.summary) ? l.summary : 'no license terms on the card';
  const head =
    l.commercial === true
      ? `commercial use ok: ${summary}`
      : l.commercial === 'conditional'
        ? `commercial use is conditional: ${summary}`
        : l.commercial === false
          ? `not cleared for commercial games: ${summary}`
          : `license unknown: ${summary}`;
  const parts = [`${plan}${head}`];
  const credit = (Array.isArray(l.obligations) ? l.obligations : []).filter(isText);
  if (credit.length) parts.push(`credit required: ${credit.join('; ')}`);
  if (l.commercial !== true) {
    const where = isText(l.source) ? l.source : "the provider's terms (the card lists no source)";
    parts.push(`check ${where}${isText(l.checked) ? ` (checked ${l.checked})` : ''}`);
  }
  return parts.join('; ');
}

function costNote(row: Row) {
  const parts = [isText(row.cost) ? row.cost : 'cost not listed on the card'];
  if (row.credits !== undefined && row.credits !== null) parts.push(`credits left: ${row.credits}`);
  return parts.join('; ');
}

function whyOf(row: Row, fit: Fit, { needs, traits }: Fit, standsFor: string[]) {
  const parts = [];
  if (standsFor.length) parts.push(`no agent capability lists ${standsFor.join(', ')}; your agent can still make a code-made stand-in`);
  else if (needs.length) parts.push(`matches need ${fit.needs.join(', ')}`);
  else parts.push(`kind ${row.kind}`);
  if (traits.length) parts.push(fit.traits.length ? `fits traits ${fit.traits.join(', ')}` : 'no trait match');
  parts.push(availabilityPhrase(row));
  parts.push(licensePhrase(row.license));
  return parts.join('; ');
}

// --------------------------------------------------------------------------------------------- ranking

const noLicense = Object.freeze({ commercial: null, summary: 'no license terms on the card' });

/**
 * The license that applies to a row. A row's own plan (from its credential) was already used to build its
 * license, so that stays. For a row without a plan, `plan` (when given, and the card is in `cards`) picks the
 * entry for that plan, else `*`; with no plan at all the row keeps the most restrictive terms it was built with.
 */
function licenseOfRow(row: Row, cards: Parameters<typeof findCapability>[0] | undefined, plan: string | undefined) {
  const own = isRecord(row.license) ? row.license : noLicense;
  if (!isText(plan) || isText(row.plan) || !cards) return own;
  const found = findCapability(cards, row.capability);
  return found ? rowLicense(found.capability, plan) : own;
}

function compare(a: Scored, b: Scored) {
  if (a.score !== b.score) return b.score - a.score;
  if (a.provider !== b.provider) return a.provider < b.provider ? -1 : 1;
  return a.capability < b.capability ? -1 : a.capability > b.capability ? 1 : 0;
}

/** Only the approved agent card is the agent: an unreviewed card that takes the id supplies nothing and blocks nothing. */
const isAgent = (row: Row) => row.provider === AGENT_PROVIDER && row.review === 'approved';
const noAgentNote = (need: string) => `the agent has no built-in capability for ${need}`;

/**
 * Rank status rows for what a game needs, and say what the agent cannot do. With `needs`, the rows whose kind or
 * `provides` names a need are listed; none of them is ever dropped, so the free and no-key options always
 * appear, however little else is reachable. The agent (the approved `agent` card only) covers a need when one of
 * its capabilities names it; else, when a capability lists the need in its card's `fallbackFor`, that capability
 * is added as a `fallback` stand-in (the best one by score; one row for all the needs it stands in for); else
 * there is no agent row and `notes` says so. Without `needs` every row is ranked and there are no notes.
 *   `cards` (a loadCards() result, Map or array) lets `plan` re-resolve licenses; without it `plan` is ignored.
 *   At most MAX_TRAITS traits count.
 */
export function suggestResult({ rows, needs, traits, plan, cards }: { rows?: any[]; needs?: string[]; traits?: string[]; plan?: string; cards?: any } = {}): { rows: Array<Row & { score: number; why: string; licenseNote: string; costNote: string; fallback?: true }>; notes: string[] } {
  const wantNeeds = tokens(needs);
  const wantTraits = tokens(traits).slice(0, MAX_TRAITS);
  const asked = { needs: wantNeeds, traits: wantTraits };
  const list = (Array.isArray(rows) ? rows : []).filter((r) => isRecord(r) && isText(r.provider) && isText(r.capability));

  const build = (row: Row, fit: Fit, standsFor: string[] = []) => {
    const license = licenseOfRow(row, cards, plan);
    const withLicense = { ...row, license };
    const score = round2(fit.needs.length * NEED_WEIGHT + fit.traits.length * TRAIT_WEIGHT + availability(row.state) + licenseFit(license.commercial));
    return {
      ...withLicense,
      score,
      why: whyOf(withLicense, fit, asked, standsFor),
      licenseNote: licenseNote(license),
      costNote: costNote(row),
      ...(standsFor.length ? { fallback: true as const } : {}),
    };
  };

  const out = [];
  const agent = [];
  for (const row of list) {
    const fit = fitOf(row, wantNeeds, wantTraits);
    if (wantNeeds.length === 0 || fit.needs.length > 0) out.push(build(row, fit));
    if (isAgent(row)) agent.push({ row, fit });
  }

  const notes = [];
  if (wantNeeds.length > 0) {
    const listed = new Set(out.map((r) => r.capability));
    const standIns = new Map(); // capability id -> { candidate, needs it stands in for }
    for (const need of wantNeeds) {
      if (agent.some((a) => a.fit.needs.includes(need))) continue; // a capability of the agent names it
      const candidates = agent.filter((a) => tokens(a.row.fallbackFor).includes(need));
      if (candidates.length === 0) {
        notes.push(noAgentNote(need));
        continue;
      }
      if (candidates.some((c) => listed.has(c.row.capability))) continue; // already in the list for another need
      const best = candidates
        .map((c) => ({ c, score: build(c.row, c.fit).score }))
        .sort((a, b) => b.score - a.score || (a.c.row.capability < b.c.row.capability ? -1 : 1))[0].c;
      const entry = standIns.get(best.row.capability) ?? { candidate: best, needs: [] };
      entry.needs.push(need);
      standIns.set(best.row.capability, entry);
    }
    for (const { candidate, needs: standsFor } of standIns.values()) out.push(build(candidate.row, candidate.fit, standsFor));
  }
  return { rows: out.sort(compare), notes };
}

// ------------------------------------------------------------------------------------------- rendering

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The suggestions as a text table: provider, capability, state and why on the first line; the license note and
 * the cost note on the two lines under it.
 */
export function renderSuggest({ rows, needs = [], traits = [], notes = [], errors = [] }: { rows: any[]; needs?: string[]; traits?: string[]; notes?: string[]; errors?: Array<{ source: string; message: string }> }) {
  const lines = [];
  const asked = needs.length ? `need ${needs.join(', ')}` : 'every kind';
  const withTraits = traits.length ? `, traits ${traits.join(', ')}` : '';
  if (rows.length === 0) {
    lines.push(`No capability matches ${asked}${withTraits}. \`pixelriver services status\` lists what is reachable.`);
  } else {
    lines.push(`Suggestions for ${asked}${withTraits}, best first:`, '');
    const pw = Math.min(24, Math.max(8, ...rows.map((r) => r.provider.length)));
    const cw = Math.min(40, Math.max(10, ...rows.map((r) => r.capability.length)));
    const sw = Math.max(5, ...rows.map((r) => String(r.state).length));
    const pad = (s: unknown, n: number) => clip(String(s), n).padEnd(n);
    lines.push(`${pad('PROVIDER', pw)}  ${pad('CAPABILITY', cw)}  ${pad('STATE', sw)}  WHY`);
    const indent = ' '.repeat(pw + cw + sw + 6);
    for (const r of rows) {
      lines.push(`${pad(r.provider, pw)}  ${pad(r.capability, cw)}  ${pad(r.state, sw)}  ${r.why}`);
      lines.push(`${indent}license: ${r.licenseNote}`, `${indent}cost: ${r.costNote}`);
    }
    lines.push('', `${rows.length} suggestion${rows.length === 1 ? '' : 's'}. Use ready, free and unverified ones; for the others the WHY column names the one step that makes them usable. \`pixelriver services status\` shows how to call each.`);
  }
  for (const n of notes) lines.push(`note: ${n}`);
  for (const e of errors) lines.push(`warning: ${e.source}: ${e.message}`);
  return lines.join('\n');
}
