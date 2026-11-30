// The style review: which art styles the owner picks for this game in the Style Browser (the game's Home page, at
// `#/review/styles`). Its state is one file in the game, `.pixelriver/styles/review.json`:
//
//   pixelriver styles browse   opens it: `pending`, with how many styles may be picked (`max`), the game in a line
//                              (`note`) and what the owner can run now (`abilities`); a pending one is kept;
//                              `--suggest` picks the styles the agent matched to the creator's picture (`suggested`)
//   the page                   sends the picks (`sendPicks`: `sent`), or records that the owner asked for a service
//                              they do not have yet (`requestSetup`: one more entry in `setup`)
//   pixelriver styles wait     hands the picks, or each setup request once, to the agent
//
// The file is data: everything read from it is checked, a style that is not in the atlas is left out and `max` is
// held to 1-4, so a file edited by hand never reaches the page or a command as it is. What a wait already handed to
// the agent (how many setup requests, and the picks) is kept beside it (`handed.json`), written only by a command (a
// wait, and `styles browse` when it prints picks no wait handed over), never by the page. So an answer given while no
// wait ran is handed over by the next one, and none is handed over twice by `pixelriver turn wait`. `review.json`
// itself has two writers, `styles browse` and the page: each reads it, then writes it whole with a rename, so a reader
// never sees half a file, but a browse that runs in the instant the user sends can lose one of the two writes.
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './services/fsutil.mts';
import { styleById } from './styles.mts';
import type { Abilities } from './styles.mts';

/** A service the owner can ask to have set up from the Style Browser: an image generator, a 3D model service, Blender. */
export type SetupService = keyof Abilities;
/**
 * One style review. `id` names it (a new one for every review; `pixelriver styles browse` keeps a pending one's).
 * `max` is how many styles may be picked (1-4), `note` the game in a line, `at` when it was opened, `abilities` what
 * the owner could run when it was last opened. `draft` are the styles picked so far in the page and `picks` the ones
 * sent, both style ids in the order picked; `setup` are the services the owner asked for, oldest first. `suggested`
 * are the styles the agent matched to the creator's own picture (`pixelriver styles browse --suggest`): picked when the
 * review opens and marked "Looks like your picture" in the page, which the owner can unpick.
 */
export type StylesReview = {
  id: string; status: 'pending' | 'sent'; max: number; note: string; at: string;
  abilities: Abilities; draft: string[]; picks: string[]; setup: { service: SetupService; at: string }[]; sentAt?: string;
  suggested: string[];
};
/** What `.pixelriver/styles/review.json` holds: nothing, something that is no review (`why`), or a review, with what was corrected in it (`notes`). */
export type StylesReviewRead = { state: 'missing' } | { state: 'unreadable'; why: string } | { state: 'ok'; review: StylesReview; notes: string[] };
type Answer = { ok: true; review: StylesReview } | { ok: false; error: string };

/** The most styles one review can ask for: each pick becomes a target frame of its own. */
export const STYLES_MAX = 4;
export const SETUP_SERVICES: readonly SetupService[] = Object.freeze(['image', 'models3d', 'blender']);
/** How long a review's `note` can be, in characters. */
export const STYLES_NOTE_MAX = 200;
/** How many setup requests one review keeps: past it the page is told to ask in chat. */
const SETUP_MAX = 50;
const REVIEW_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const isSetupService = (v: unknown): v is SetupService => SETUP_SERVICES.some((s) => s === v);
const isAbilities = (v: unknown): v is Abilities => isObj(v) && SETUP_SERVICES.every((s) => typeof v[s] === 'boolean');
const isIdList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
/** Text as part of one line: control, format and line-separator characters become a space. */
const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/ {2,}/g, ' ').trim();

/** A review's note as it is stored: one line, at most STYLES_NOTE_MAX characters. */
export const stylesNote = (text: string) => [...oneLine(text)].slice(0, STYLES_NOTE_MAX).join('').trim();

/** The review's file in the game at `root`. */
export const stylesReviewFile = (root: string) => path.join(root, '.pixelriver', 'styles', 'review.json');
const handedFile = (root: string) => path.join(root, '.pixelriver', 'styles', 'handed.json');

/**
 * The ids of `list` that are styles in the atlas, each once, at most `max` of them, in order; `left` is how many were
 * left out. A style listed under an id of before (a review an earlier PixelRiver wrote) is given under its id of now.
 */
function knownStyles(list: readonly unknown[], max: number): { ids: string[]; left: number } {
  const ids: string[] = [];
  for (const item of list) {
    const id = typeof item === 'string' ? styleById(item)?.id : undefined;
    if (id !== undefined && ids.length < max && !ids.includes(id)) ids.push(id);
  }
  return { ids, left: list.length - ids.length };
}

/**
 * `data` (the parsed file) as a review. What cannot be a review at all gives `unreadable` with the reason; what can be
 * read but was not written by PixelRiver is corrected and named in `notes`: `max` outside 1-4 is held to it, a style
 * that is not in the atlas (or is listed twice, or past `max`) and a setup request for no known service are left out.
 */
export function parseStylesReview(data: unknown): StylesReviewRead {
  const no = (why: string): StylesReviewRead => ({ state: 'unreadable', why });
  if (!isObj(data)) return no('it is not a JSON object');
  const { id, status, note, at, abilities, sentAt } = data;
  if (typeof id !== 'string' || !REVIEW_ID_RE.test(id)) return no('it has no review id');
  if (status !== 'pending' && status !== 'sent') return no('its status is neither pending nor sent');
  if (typeof data.max !== 'number' || !Number.isFinite(data.max)) return no('max is not a number');
  if (typeof note !== 'string') return no('note is not text');
  if (!isTime(at)) return no('at is not a time');
  if (!isAbilities(abilities)) return no('abilities does not say true or false for image, models3d and blender');
  if (!Array.isArray(data.draft) || !Array.isArray(data.picks) || !Array.isArray(data.setup)) return no('draft, picks and setup must be lists');
  // a review written before suggestions has none
  if (data.suggested !== undefined && !Array.isArray(data.suggested)) return no('suggested must be a list');
  const notes: string[] = [];
  const max = Math.min(STYLES_MAX, Math.max(1, Math.trunc(data.max)));
  if (max !== data.max) notes.push(`max was ${data.max}: it reads as ${max} (a review takes 1 to ${STYLES_MAX} styles)`);
  const draft = knownStyles(data.draft, max);
  const picks = knownStyles(data.picks, max);
  const suggested = knownStyles(Array.isArray(data.suggested) ? data.suggested : [], max);
  for (const [name, list] of [['draft', draft], ['picks', picks], ['suggested', suggested]] as const) {
    if (list.left) notes.push(`${name}: ${list.left} left out (not a style in the atlas, listed twice, or more than max)`);
  }
  if (status === 'sent' && picks.ids.length === 0) return no('it is marked sent and names no style in the atlas');
  const setup: StylesReview['setup'] = [];
  for (const entry of data.setup.slice(0, SETUP_MAX)) {
    if (isObj(entry) && isSetupService(entry.service) && isTime(entry.at)) setup.push({ service: entry.service, at: entry.at });
  }
  if (setup.length !== data.setup.length) notes.push(`setup: ${data.setup.length - setup.length} left out (not a request for image, models3d or blender, or past ${SETUP_MAX})`);
  const review: StylesReview = {
    id, status, max, note: stylesNote(note), at,
    abilities: { image: abilities.image, models3d: abilities.models3d, blender: abilities.blender },
    draft: draft.ids, picks: picks.ids, setup, suggested: suggested.ids,
    ...(isTime(sentAt) ? { sentAt } : {}),
  };
  return { state: 'ok', review, notes };
}

/** What the game at `root` holds as its style review: see StylesReviewRead. Never throws. */
export function inspectStylesReview(root: string): StylesReviewRead {
  let text: string;
  try {
    text = readFileSync(stylesReviewFile(root), 'utf8');
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return { state: 'missing' };
    return { state: 'unreadable', why: `it cannot be read (${err instanceof Error ? oneLine(err.message) : 'unknown error'})` };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { state: 'unreadable', why: 'it is not JSON' };
  }
  return parseStylesReview(data);
}

/** The game's style review, corrected as parseStylesReview says, or null when there is none or the file is no review. */
export function readStylesReview(root: string): StylesReview | null {
  const read = inspectStylesReview(root);
  return read.state === 'ok' ? read.review : null;
}

/** Write the review to `.pixelriver/styles/review.json`: a temp file, then a rename, so a reader never sees half of it. */
export function writeStylesReview(root: string, r: StylesReview): void {
  const stored: StylesReview = {
    id: r.id, status: r.status, max: r.max, note: r.note, at: r.at,
    abilities: { image: r.abilities.image, models3d: r.abilities.models3d, blender: r.abilities.blender },
    draft: [...r.draft], picks: [...r.picks], setup: r.setup.map((s) => ({ service: s.service, at: s.at })),
    ...(r.sentAt === undefined ? {} : { sentAt: r.sentAt }), suggested: [...r.suggested],
  };
  writeFileAtomic(stylesReviewFile(root), `${JSON.stringify(stored, null, 2)}\n`);
}

/**
 * Open the game's style review, as `pixelriver styles browse` does. A pending one is kept: its id, its start time, the
 * draft (cut to a lower `max`) and the setup requests stay, `abilities` is replaced, and `max` and `note` change only
 * when given. Anything else (none, one that was sent, a file that is no review) is replaced by a new pending review,
 * with `max` 4 and an empty note unless given. `kept` says which happened. `suggest` (styles of the atlas, at most
 * `max`) replaces the suggestions and puts them first among the picks so far; left out, a pending review keeps its own.
 */
export function openStylesReview(root: string, { max, note, abilities, suggest, now = new Date() }: { max?: number; note?: string; abilities: Abilities; suggest?: readonly string[]; now?: Date }): { review: StylesReview; kept: boolean } {
  const current = readStylesReview(root);
  const pending = current?.status === 'pending' ? current : null;
  const limit = max ?? pending?.max ?? STYLES_MAX;
  if (!Number.isInteger(limit) || limit < 1 || limit > STYLES_MAX) throw new RangeError(`max must be a whole number from 1 to ${STYLES_MAX}`);
  const line = note === undefined ? (pending?.note ?? '') : stylesNote(note);
  // each suggestion under its id of now (an id of before names the same style)
  const asked = suggest?.flatMap((id) => { const e = styleById(id); return e ? [e.id] : []; });
  if (suggest !== undefined && asked !== undefined && (asked.length !== suggest.length || asked.length > limit || new Set(asked).size !== asked.length)) {
    throw new RangeError(`suggest takes 1 to ${limit} different styles of the atlas`);
  }
  const suggested = asked === undefined ? (pending?.suggested ?? []).slice(0, limit) : asked;
  const base = pending?.draft ?? [];
  const draft = (asked === undefined ? base : [...asked, ...base.filter((id) => !asked.includes(id))]).slice(0, limit);
  const review: StylesReview = pending
    ? { ...pending, max: limit, note: line, abilities, draft, suggested }
    : { id: randomBytes(8).toString('hex'), status: 'pending', max: limit, note: line, at: now.toISOString(), abilities, draft, picks: [], setup: [], suggested };
  writeStylesReview(root, review);
  return { review, kept: pending !== null };
}

const refuse = (error: string): Answer => ({ ok: false, error });

/** The pending review an answer from the page is for, or the refusal the page shows (in the owner's words). */
function pendingReview(root: string): { review: StylesReview } | { refusal: Answer } {
  const review = readStylesReview(root);
  if (!review) return { refusal: refuse('There is no style review to answer. Ask your agent to open the Style Browser again.') };
  if (review.status !== 'pending') return { refusal: refuse('These picks were already sent. Ask your agent to open the Style Browser again to change them.') };
  return { review };
}

/**
 * `list` (what the page sent) as the styles picked in a review of `max`: style ids of the atlas, each once, at most
 * `max` of them (none is a list too). Else why it is not one, in the owner's words.
 */
function checkPicks(list: unknown, max: number): { ids: string[] } | { problem: string } {
  if (!isIdList(list)) return { problem: 'The picks did not arrive as a list of styles. Reload the page, then try again.' };
  if (list.length > max) return { problem: max === 1 ? 'Pick one style.' : `Pick at most ${max} styles.` };
  if (new Set(list).size !== list.length) return { problem: 'A style is picked twice. Pick each style once.' };
  // each pick under its id of now (a page left open across an update may still send an id of before)
  const ids = list.flatMap((id) => { const e = styleById(id); return e ? [e.id] : []; });
  if (ids.length !== list.length) return { problem: 'One of the picks is not a style PixelRiver knows. Reload the page, then pick again.' };
  if (new Set(ids).size !== ids.length) return { problem: 'A style is picked twice. Pick each style once.' };
  return { ids };
}

/**
 * The owner sends their picks: 1 to `max` different styles of the atlas, in the order picked. The review becomes
 * `sent`. Anything else is refused with a sentence for the owner, and nothing is written.
 * @param picks what the page sent: unchecked
 */
export function sendPicks(root: string, picks: unknown, now: Date = new Date()): Answer {
  const open = pendingReview(root);
  if ('refusal' in open) return open.refusal;
  const got = checkPicks(picks, open.review.max);
  if ('problem' in got) return refuse(got.problem);
  if (got.ids.length === 0) return refuse('Pick at least one style.');
  const review: StylesReview = { ...open.review, status: 'sent', draft: [...got.ids], picks: got.ids, sentAt: now.toISOString() };
  writeStylesReview(root, review);
  return { ok: true, review };
}

/**
 * The owner asks for a service they do not have yet (`image`, `models3d` or `blender`): one more entry in `setup`,
 * which `pixelriver styles wait` hands to the agent. `draft`, when given, is the picks so far (0 to `max` different
 * styles): it is kept with the request, so the picks are still there once the service is set up. A service already
 * asked for that no wait handed over yet is not asked for twice. Anything else is refused with a sentence for the
 * owner, and nothing is written.
 * @param service what the page sent: unchecked
 * @param draft what the page sent, or nothing (the draft stays as it is): unchecked
 */
export function requestSetup(root: string, service: unknown, draft?: unknown, now: Date = new Date()): Answer {
  const open = pendingReview(root);
  if ('refusal' in open) return open.refusal;
  const r = open.review;
  if (!isSetupService(service)) return refuse('That is not a service the Style Browser can ask for. Reload the page, then try again.');
  const got = draft === undefined || draft === null ? { ids: r.draft } : checkPicks(draft, r.max);
  if ('problem' in got) return refuse(got.problem);
  const waiting = notHandedOver(root, r).setup.some((s) => s.service === service);
  if (!waiting && r.setup.length >= SETUP_MAX) return refuse('Setup was asked for many times in this review. Tell your agent in chat what you need.');
  const review: StylesReview = {
    ...r,
    draft: got.ids,
    setup: waiting ? r.setup : [...r.setup, { service, at: now.toISOString() }],
  };
  writeStylesReview(root, review);
  return { ok: true, review };
}

/** What a wait already handed to the agent of review `id`: how many of its setup requests, and whether its picks. Nothing for another review. */
function handedOver(root: string, id: string): { setup: number; picks: boolean } {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(handedFile(root), 'utf8'));
  } catch {
    return { setup: 0, picks: false }; // no wait handed anything over yet
  }
  if (!isObj(data) || data.id !== id) return { setup: 0, picks: false };
  return { setup: typeof data.setup === 'number' && Number.isInteger(data.setup) && data.setup > 0 ? data.setup : 0, picks: data.picks === true };
}

/**
 * What of `review` no wait has handed to the agent yet: the setup requests after the ones handed over, and its picks
 * (once they are sent). The marker counts requests: when it counts more than the list holds (the list was cut by
 * hand), none of this list was handed over.
 */
export function notHandedOver(root: string, review: StylesReview): { setup: StylesReview['setup']; picks: boolean } {
  const handed = handedOver(root, review.id);
  const from = handed.setup > review.setup.length ? 0 : handed.setup;
  return { setup: review.setup.slice(from), picks: review.status === 'sent' && !handed.picks };
}

/** Record that what `review` holds now was handed to the agent: its setup requests, and its picks when they are sent. */
export function markHandedOver(root: string, review: StylesReview): void {
  writeFileAtomic(handedFile(root), `${JSON.stringify({ id: review.id, setup: review.setup.length, picks: review.status === 'sent' }, null, 2)}\n`);
}

/**
 * The id of the game's style review when it holds an answer no wait has handed to the agent yet (the picks, or while
 * it is open a setup request), else null: `pixelriver turn wait` asks, so an answer given before it began is not lost.
 */
export function stylesToHandOver(root: string): string | null {
  const review = readStylesReview(root);
  if (!review) return null;
  const left = notHandedOver(root, review);
  return (review.status === 'sent' ? left.picks : left.setup.length > 0) ? review.id : null;
}
