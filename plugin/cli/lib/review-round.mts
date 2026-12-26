// The round: the kind of review (./review-page.mts) in which the owner marks the items of a look review: per item a
// check (almost perfect), an X (not this, with what to keep all the same) or nothing, notes with marks on the items,
// then Send round. It reads and writes the stores of ./play-review.mts (the review session with its rounds, items,
// looks, sends and the agent's summaries) and the session's notes (./play.mts). Its place in the Home page is
// `#/review/target-images`: the game's newest look review. A second `pixelriver targets review` adds a round to the
// same review, and the open page shows it. Once a look is locked after the newest round, the review is read-only.
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import { readTargets } from './game-targets.mts';
import { field, isRecord } from './guards.mts';
import { noteSummary } from './note-kit.mts';
import { toPosix } from './paths.mts';
import { deleteNote, listNotes, MAX_NOTE_ITEMS, MAX_NOTE_NAME, MAX_NOTE_TEXT, parseEditForm, parseNoteForm, readNote, sessionDir, updateNote, writeNote } from './play.mts';
import {
  KEEP_ASPECTS, LOOK_MARKS, MARK_INK, MAX_REVIEW_FRAMES, MAX_REVIEW_IMAGES, MAX_SEND_NOTE, newestReview, readLooks, readSends, readSummaries, REVIEW_FILE_BASE, REVIEW_FRAME_BASE, REVIEW_TAGS, reviewImages,
  SAMPLE_GROUNDS, legacyPending, reviewPickupPending, withReviewLock, writeLook, writeSend,
} from './play-review.mts';
import type { ReviewImage, ReviewSession } from './play-review.mts';
import { REVIEW_FILES_FROM, registerReviewKind } from './review-page.mts';
import { roundStamp, roundView } from './review-round.page.mjs';
import type { RoundData, RoundItem } from './review-round.page.mjs';
import { findFrames, MAX_PEN_POINTS } from './targets.mts';

/** The round's place in the Home page: `#/review/target-images`. */
export const ROUND_REVIEW_ID = 'target-images';
/** Note n's pictures are the page's files NOTE_FILE_BASE + 2n - 2 (the frame with its marks, or the frame) and + 2n - 1 (the clean frame). */
export const NOTE_FILE_BASE = REVIEW_FILES_FROM;
const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
type Safe = {
  <T>(f: () => T): T | null;
  <T, F>(f: () => T, fallback: F): T | F;
};
const safe: Safe = <T, F = null>(f: () => T, fallback: F | null = null): T | F | null => {
  try {
    return f();
  } catch {
    return fallback;
  }
};

/**
 * A review item's file in the session, as images.json names it (`images/<n>.<ext>`, a frame sequence `images/<n>`), and
 * a sequence's frames (`images/<n>/<k>.<ext>`); anything else is never served (and the page server serves only the
 * content types it knows: a palette file is read on the server, never served).
 */
const ITEM_FILE_RE = /^images\/\d{1,3}(\.(png|jpe?g|webp|svg|gif|glb|gltf|wav|mp3|ogg|m4a|flac|webm|mp4|ttf|otf|woff2?|md|txt|gpl|hex|pal|json))?$/;
const FRAME_FILE_RE = /^images\/\d{1,3}\/\d{1,3}\.(png|jpe?g|webp)$/;
/** A frame sequence's frames, as images.json lists them, when they are all the page may serve; else null. */
function sequenceFrames(im: ReviewImage): string[] | null {
  const a = im.anim;
  if (!a || !isRecord(a) || a.type !== 'frames' || !Array.isArray(a.files) || typeof a.base !== 'number' || !Number.isSafeInteger(a.base)) return null;
  if (a.base < REVIEW_FRAME_BASE || a.base + a.files.length > REVIEW_FRAME_BASE + MAX_REVIEW_FRAMES) return null;
  return a.files.every((f) => typeof f === 'string' && FRAME_FILE_RE.test(f) && f.startsWith(`images/${im.n}/`)) ? a.files : null;
}
/** An item as the page shows it: its kind and what that kind needs (frames and clips, length, lines, colours). */
function itemSummary(im: ReviewImage) {
  const a = im.anim;
  const anim = a && isRecord(a) && Number.isSafeInteger(a.frames) ? { type: a.type, frames: a.frames, fps: a.fps ?? 12, w: a.w ?? null, h: a.h ?? null, ...(a.type === 'sheet' ? { cols: a.cols, rows: a.rows } : {}), ...(a.type === 'atlas' ? { rects: a.rects ?? [], clips: a.clips ?? [] } : {}), ...(a.type === 'frames' ? { base: a.base } : {}) } : null;
  return { n: im.n, round: im.round ?? null, kind: im.kind ?? 'image', state: im.state ?? null, title: im.title ?? null, w: im.w ?? null, h: im.h ?? null, file: im.file, bytes: im.bytes ?? null, ...(anim ? { anim } : {}), ...(Number.isFinite(im.duration) ? { duration: im.duration } : {}), ...(Number.isSafeInteger(im.lines) ? { lines: im.lines } : {}), ...(Array.isArray(im.palette) ? { palette: im.palette } : {}) };
}
const servable = (im: ReviewImage) => typeof im.n === 'number' && Number.isSafeInteger(im.n) && im.n >= 1 && im.n <= MAX_REVIEW_IMAGES && typeof im.file === 'string' && ITEM_FILE_RE.test(im.file) && (field(im.anim, 'type') !== 'frames' || Boolean(sequenceFrames(im)));

/** The game's look review the page shows: the newest one (an ended one is shown read-only), or null. */
const reviewOf = (root: string) => safe(() => newestReview(root, { open: true }) ?? newestReview(root));

/**
 * The lock made after the review's newest round, as the page says it: `Locked 2 Nov. Image 5 is the look.` (the items
 * are the ones whose file the lock names), or null while nothing is locked since that round.
 */
function lockLine(root: string, session: ReviewSession, items: ReviewImage[]) {
  const latest = session.review.rounds?.at(-1);
  if (!latest) return null;
  // a lock's time has whole seconds: one in the round's second counts as after it
  const since = Math.floor(Date.parse(latest.at) / 1000) * 1000;
  const t = safe(() => readTargets(root));
  const lock = t?.ok ? (t.data?.locks ?? []).filter((l) => Date.parse(l.at) >= since).at(-1) : null;
  if (!lock) return null;
  const d = new Date(lock.at);
  const day = Number.isNaN(d.getTime()) ? '' : ` ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const names = new Set((lock.images ?? []).map((im) => toPosix(String(im?.source ?? ''))).filter(Boolean));
  const picked = items.filter((im) => names.has(toPosix(String(im.source ?? ''))) || names.has(`.pixelriver/play/${session.id}/${im.file}`));
  const word = (im: ReviewImage) => ((im.kind ?? 'image') === 'image' ? 'Image' : 'Item');
  const what = picked.length === 1 ? ` ${word(picked[0])} ${picked[0].n} is the look.`
    : picked.length > 1 ? ` ${picked.every((im) => word(im) === 'Image') ? 'Images' : 'Items'} ${picked.slice(0, -1).map((im) => im.n).join(', ')} and ${picked.at(-1)!.n} are the look.` : '';
  return `Locked${day}.${what}`;
}

// Bind the open confirmation to the ordered private copies and the item labels shown in Studio.
function identityOf(session: ReviewSession, images: ReviewImage[]) {
  return createHash('sha256').update(JSON.stringify([session.id, session.review.rounds, images])).digest('hex');
}

/** The review as the page gets it (see ./review-page.mts `data`). */
function roundData(root: string, id: unknown) {
  if (id !== ROUND_REVIEW_ID) return null;
  const session = reviewOf(root);
  const common = { tags: REVIEW_TAGS, keep: KEEP_ASPECTS, ink: MARK_INK, grounds: SAMPLE_GROUNDS, limits: { text: MAX_NOTE_TEXT, name: MAX_NOTE_NAME, items: MAX_NOTE_ITEMS, penPoints: MAX_PEN_POINTS, sendNote: MAX_SEND_NOTE }, base: { note: NOTE_FILE_BASE, item: REVIEW_FILE_BASE } };
  const target = safe(() => {
    const t = readTargets(root);
    return t.ok && t.data?.locks?.length ? t.data.locks.at(-1)!.at : null;
  });
  if (!session) {
    // no round yet: the pictures the agent is making are counted, so the page can say how far it is
    const have = safe(() => findFrames(root, { all: true }).length, 0);
    if (!have) return null;
    return { ...common, where: 'Target images', making: { have }, session: null, identity: null, scope: null, rounds: [], images: [], looks: {}, sends: [], legacy: null, sentAt: null, lastSend: null, summaries: [], notes: [], locked: null, ended: false, target };
  }
  const all = reviewImages(root, session.id);
  const items = all.filter(servable);
  // A pickup writes individual acknowledgments before committing the group. Ignore provisional
  // markers on a stalled pickup. Read the notes first so a concurrent start cannot slip between checks.
  const notes = listNotes(root, session.id);
  const incomplete = safe(() => reviewPickupPending(root, session.id), true);
  const history = safe(() => readSends(root, session.id));
  const sends = history ?? [];
  const legacy = legacyPending(sends);
  const last = legacy ? null : sends.at(-1);
  const acknowledged = sends.findLast(s => s.delivered)?.seen?.notes;
  const latest = session.review.rounds?.at(-1) ?? null;
  const mine = latest ? items.filter((im) => im.round === latest.r) : items;
  // a round of one item is named by the item (or by what the round is of): Home's row for it reads "Mark it"
  const name = mine.length === 1 ? mine[0].title ?? latest?.scope ?? session.review.scope ?? 'One item' : mine.every((im) => (im.kind ?? 'image') === 'image') ? 'Target images' : 'Target items';
  const locked = !history ? 'Studio couldn’t verify the send history. Request a review check in Agent Chat.' :
    lockLine(root, session, all) ?? (session.ended ? 'This round has ended.' : null);
  return {
    ...common,
    where: items.length === 1 || !latest ? name : `${name} · round ${latest.r}`,
    making: null,
    session: session.id,
    identity: identityOf(session, all),
    scope: session.review.scope ?? null,
    rounds: (session.review.rounds ?? []).map((r) => ({ r: r.r, at: r.at ?? null, scope: r.scope ?? null, images: Array.isArray(r.images) ? r.images : [] })),
    images: items.map(itemSummary),
    looks: readLooks(root, session.id),
    sends: sends.map((s) => s.k),
    legacy,
    sentAt: last?.at ?? null,
    // what the last send sent (each note's revision, each look): the page counts what changed since
    lastSend: last ? { at: last.at, request: last.request, round: last.round, notes: last.seen?.notes ?? null, looks: last.seen?.looks ?? null } : null,
    summaries: readSummaries(root, session.id).map((s) => ({ r: s.r, text: typeof s.text === 'string' ? s.text : '', at: s.at ?? null })),
    notes: notes.map(note => noteSummary((incomplete || session.ended) && note.delivered?.noReply && field(acknowledged, note.n) !== note.rev
      ? { ...note, delivered: null } : note)),
    locked,
    ended: Boolean(session.ended),
    target,
  };
}

/** The page's files list per session, kept while images.json and the notes folder are unchanged. */
const filesCache = new Map();
function filesKey(dir: string) {
  // the size too: two writes within one tick of a coarse file-system clock (HFS+, exFAT) still change the key
  const m = (p: string) => {
    try {
      const st = statSync(p);
      return `${st.mtimeMs}/${st.size}`;
    } catch {
      return 0;
    }
  };
  return `${m(path.join(dir, 'images.json'))}:${m(path.join(dir, 'notes'))}`;
}

/** The review's files by index: the notes' pictures from NOTE_FILE_BASE, item n at REVIEW_FILE_BASE + n - 1, a frame sequence's frames from its base. */
function roundFiles(root: string) {
  const session = reviewOf(root);
  if (!session) return [];
  const dir = sessionDir(root, session.id);
  const key = filesKey(dir) + ':' + session.review.rounds.length;
  const hit = filesCache.get(session.id);
  if (hit && hit.key === key) return hit.list;
  const list = [];
  for (const note of listNotes(root, session.id)) {
    const at = NOTE_FILE_BASE + 2 * (note.n - 1);
    if (at + 1 >= REVIEW_FILE_BASE) break;
    const marked = note.marked || note.frame;
    if (marked) list[at] = path.resolve(root, marked);
    if (note.frame) list[at + 1] = path.resolve(root, note.frame);
  }
  for (const im of reviewImages(root, session.id)) {
    if (!servable(im)) continue;
    const frames = sequenceFrames(im);
    // frames: sequenceFrames found the anim's base a safe integer; servable above: n is a safe integer, file a string
    if (frames) frames.forEach((f, k) => { list[(im.anim as { base: number }).base + k] = path.join(dir, f); });
    else list[REVIEW_FILE_BASE + (im.n as number) - 1] = path.join(dir, im.file as string);
  }
  filesCache.set(session.id, { key, list });
  return list;
}

/** A send of the page for the round: a note (new, edited, deleted), a check or an X, or the round itself. */
function roundSubmit(form: URLSearchParams, root: string) {
  const current = reviewOf(root);
  if (!current) return { json: { ok: false, error: 'This round is no longer here. Go back to Home.' } };
  try {
    return withReviewLock(root, current.id, () => submitLocked(form, root, current.id));
  } catch (err) {
    const code = field(field(field(err, 'details'), 'error'), 'code');
    if (code === 'targets-send-stale') return { json: { ok: false, error: 'The review changed. Go back and check the round before sending.' } };
    if (code === 'targets-review-unavailable') return { json: { ok: false, error: 'Keep your draft. Check storage and folder permissions, then retry.' } };
    if (code === 'targets-review-busy') return { json: { ok: false, error: 'The review is busy. Try again in a moment.' } };
    if (code === 'targets-send-incomplete') return { json: { ok: false, error: 'Studio couldn’t verify this round. Keep your draft and request a review check in Agent Chat.' } };
    if (code === 'targets-send-legacy') return { json: { ok: false, error: 'Check the current version in Studio before replacing a pending send.' } };
    throw err;
  }
}

function submitLocked(form: URLSearchParams, root: string, locked: string) {
  const session = reviewOf(root);
  if (session && session.id !== locked) return { json: { ok: false, error: 'This review has changed. Reopen it from Studio.' } };
  const refuse = (error: string) => ({ json: { ok: false, error } });
  const conflict = (error: string) => ({ json: { ok: false, error, conflict: true } });
  if (!session || form.get('review') !== ROUND_REVIEW_ID) return refuse('This round is no longer here. Go back to Home.');
  if (session.ended) return refuse('This round has ended.');
  if (form.has('session') && form.get('session') !== session.id) return refuse('This review has changed. Reopen it from Studio.');
  if (lockLine(root, session, reviewImages(root, session.id))) return refuse('This round is locked: the look is picked.');
  // whatever this send writes (a note, an edit, a deletion) shows in the files list at once
  filesCache.delete(session.id);
  const id = session.id;
  const action = form.get('action');
  if (action === 'note') {
    // a note keeps where in its item it is (subject.at: the frame, time, range, view or lines)
    const parsed = parseNoteForm(form, { tags: REVIEW_TAGS, anchors: true });
    if (parsed.error) return refuse(parsed.error);
    // A reply can disappear after the note was written. A retry belongs to the same still-open editor.
    const requests = form.getAll('noteRequest');
    const context: unknown = parsed.input.context;
    const savedContext: Record<string, unknown> = isRecord(context) ? { ...context } : {};
    delete savedContext.reviewReceipt;
    if (requests.length) {
      const [request] = requests;
      if (requests.length !== 1 || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(request) || form.get('session') !== id) {
        return refuse('Check this review in Studio before saving the note.');
      }
      const target = createHash('sha256').update(JSON.stringify([parsed.input.subject, savedContext])).update(parsed.input.frame ?? '').digest('hex');
      const text = createHash('sha256').update(JSON.stringify([parsed.input.name, parsed.input.items])).digest('hex');
      const prior = listNotes(root, id, { deleted: true }).find((n) => field(field(n.context, 'reviewReceipt'), 'request') === request);
      if (prior) {
        const receipt = field(prior.context, 'reviewReceipt');
        if (prior.deleted || prior.rev !== 1 || field(receipt, 'target') !== target) return conflict('This note changed after saving. Copy your edits, then check the review.');
        // Never report later typing as saved when the earlier attempt actually landed.
        return { json: { ok: true, note: noteSummary(prior), noteRequest: request, previousDraft: field(receipt, 'text') !== text } };
      }
      savedContext.reviewReceipt = { request, target, text };
    }
    return { json: { ok: true, note: noteSummary(writeNote(root, id, { ...parsed.input, context: savedContext })), ...(requests.length ? { noteRequest: requests[0] } : {}) } };
  }
  if (action === 'update' || action === 'delete') {
    const n = Number(form.get('n'));
    const note = Number.isSafeInteger(n) && n > 0 ? readNote(root, id, n) : null;
    if (!note || note.deleted) return conflict(action === 'delete' ? 'That note is gone.' : 'That note was deleted. Copy your edits before closing.');
    // An older tab may finish saving after another edit. Only older clients omit the revision.
    const expected = form.getAll('expectedRev');
    if (expected.length && (expected.length !== 1 || expected[0] !== String(note.rev))) {
      // A lost reply to an edit may be retried. Confirm the exact saved version without writing it twice.
      if (action === 'update' && expected.length === 1 && expected[0] === String(note.rev - 1)) {
        const retry = parseEditForm(form, { tags: REVIEW_TAGS });
        if (!retry.error && retry.input.name === (note.named === false ? '' : note.name) && JSON.stringify(retry.input.items) === JSON.stringify(note.items)) {
          return { json: { ok: true, note: noteSummary(note) } };
        }
      }
      return conflict(action === 'delete' ? 'This note changed. Review it before deleting.' : 'This note changed. Copy your edits, then reopen the note.');
    }
    if (action === 'delete') return { json: { ok: true, deleted: deleteNote(root, id, n).n } };
    const parsed = parseEditForm(form, { tags: REVIEW_TAGS });
    if (parsed.error) return refuse(parsed.error);
    if (!parsed.input.items.some((it) => it.text || it.mark) && !note.subject) return refuse('Write what you noticed (or mark the snapshot) first.');
    return { json: { ok: true, note: noteSummary(updateNote(root, id, n, parsed.input)) } };
  }
  if (action === 'send') {
    // A poll can be behind, including after a successful send whose reply never reached the page.
    if (form.get('session') !== id || form.getAll('stamp').length !== 1) return refuse('Reopen the review and check the current round before sending.');
    const identity = identityOf(session, reviewImages(root, id));
    const current = roundStamp(id, session.review.rounds?.at(-1)?.r, readSends(root, id).at(-1)?.k, readLooks(root, id), listNotes(root, id), identity);
    if (form.get('stamp') !== current) return refuse('The review changed. Go back and check the round before sending.');
    const request = form.get('request') ?? '';
    if (request && !/^[a-f0-9-]{36}$/.test(request)) return refuse('Reopen the review and try again.');
    const replacement = form.getAll('replaceLegacy');
    if (replacement.length && (replacement.length !== 1 || !form.has('stamp') || !/^[1-9]\d*$/.test(replacement[0]) || !Number.isSafeInteger(Number(replacement[0])))) {
      return refuse('Check the pending send in Studio first.');
    }
    const round = session.review.rounds.at(-1)?.r;
    if (!round) return refuse('Reopen the review before sending.');
    const send = writeSend(root, id, { note: String(form.get('note') ?? ''), request, expectedRound: round, ...(replacement.length ? { replaceLegacy: Number(replacement[0]) } : {}) });
    return { json: { ok: true, send: { k: send.k, at: send.at, seen: send.seen }, round: send.round } };
  }
  if (action === 'look') {
    const n = Number(form.get('n'));
    const raw = String(form.get('mark') ?? '');
    const mark = raw === '' ? null : raw;
    if (!Number.isSafeInteger(n) || n < 1) return refuse('That item is not in this review.');
    if (mark !== null && !LOOK_MARKS.includes(mark)) return refuse('An item is marked with a check, an X or nothing.');
    const keep = String(form.get('keep') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    try {
      return { json: { ok: true, n, look: writeLook(root, id, { n, mark, keep }) } };
    } catch (err) {
      if (field(field(field(err, 'details'), 'error'), 'code') === 'targets-image-missing') return refuse('That item is not in this review.');
      throw err;
    }
  }
  return refuse('Unknown action.');
}

// roundData's result is what the round's view reads as RoundData (./review-round.page.d.mts, which may import no Node
// module). Its items, looks, rounds, sends and summaries hold fields as the files hold them (play-review.mts and play.mts
// keep those unknown for now), so this pins every field by name both ways, and by type the fields whose Node types are
// known.
type Pin<T extends true> = T;
type RoundDataNode = NonNullable<ReturnType<typeof roundData>>;
type RoundKnown = 'tags' | 'keep' | 'ink' | 'grounds' | 'limits' | 'base' | 'where' | 'making' | 'session' | 'identity' | 'sends' | 'legacy' | 'locked' | 'ended' | 'target';
type _RoundDataFields = Pin<[keyof RoundDataNode] extends [keyof RoundData] ? ([keyof RoundData] extends [keyof RoundDataNode] ? true : false) : false>;
type _RoundDataKnown = Pin<Pick<RoundDataNode, RoundKnown> extends Pick<RoundData, RoundKnown> ? true : false>;
type _RoundItemFields = Pin<[keyof ReturnType<typeof itemSummary>] extends [keyof RoundItem] ? ([keyof RoundItem] extends [keyof ReturnType<typeof itemSummary>] ? true : false) : false>;

// -------------------------------------------------------------------------------------------------- the browser part
// The round's view (roundView, the round kind's render) is in ./review-round.page.mjs, whose text ships as it is.

/** The round's styles: the verdict, the keep-chips, the summary card and the send sheet. */
export const ROUND_CSS = `<style>
.vseg{flex:none;display:flex;gap:var(--sp-2);margin-left:auto}
.vseg[hidden]{display:none}
.vseg .btn{font-weight:600}
.vseg .btn.v-check{border-color:var(--acc-line)}
.vseg .btn.v-check .ic{color:var(--acc)}
.vseg .btn.v-x{border-color:var(--rej-line)}
.vseg .btn.v-x .ic{color:var(--rej)}
.vseg .btn.v-check[aria-pressed="true"]{border-color:var(--acc);background:var(--acc);color:var(--acc-ink);box-shadow:0 0 0 3px var(--acc-soft)}
.vseg .btn.v-x[aria-pressed="true"]{border-color:var(--rej-fill);background:var(--rej-fill);color:var(--rej-ink);box-shadow:0 0 0 3px var(--rej-soft)}
.vseg .btn[aria-pressed="true"] .ic{color:inherit}
.vseg .btn[aria-pressed="true"] .kbd{border-color:currentColor;background:transparent;color:inherit}
.vseg .kbd{margin-left:1px}
.rv-keep{flex:1 1 100%;display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;min-width:0;padding-bottom:2px}
.rv-keep[hidden]{display:none}
.rv-keep-label{flex:none;color:var(--muted);font-size:var(--fs-ui);font-weight:600}
.rv-keep .chips{gap:6px;min-width:0}
.rv-keep .chip{flex:none;min-height:28px;padding:0 10px;font-size:var(--fs-ui)}
.rv-keep .chip[aria-pressed="true"]{background:linear-gradient(var(--acc-soft),var(--acc-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--acc-line);color:var(--acc)}
.rsum{display:flex;flex-direction:column;gap:8px;padding:13px;border-radius:var(--r-lg);background:linear-gradient(var(--tgt-soft),var(--tgt-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--tgt-line)}
.rsum-head{display:flex;align-items:center;gap:9px;min-width:0}
.rsum-head .card-ico{width:28px;height:28px;border-radius:var(--r-md);background:var(--surface-1);color:var(--tgt);box-shadow:inset 0 0 0 1px var(--tgt-line)}
.rsum-titles{display:flex;flex-direction:column;min-width:0}
.rsum .rsum-title{color:var(--tgt)}
.rsum-text{color:var(--text);font-size:var(--fs-ui);line-height:1.5;overflow-wrap:anywhere}
.rsum-text .prose>*{margin:0}
.rsum-text .prose>*+*{margin-top:.55em}
.rsum-text :is(h4,h5){font-size:var(--fs-ui);font-weight:700;line-height:1.3}
.rsum-text :is(ul,ol){padding-left:1.25em;list-style:disc}
.rsum-text ol{list-style:decimal}
.rsum-text li+li{margin-top:.3em}
.rsum-text strong{font-weight:650}
.rsum-text.clamp{display:-webkit-box;-webkit-line-clamp:8;-webkit-box-orient:vertical;overflow:hidden}
.rsum .linkbtn{align-self:flex-start;margin:-4px 0 -2px -6px}
.sheet.rsend{width:min(480px,calc(100vw - 24px));height:fit-content;max-height:calc(100dvh - 24px);margin:auto;border:1px solid var(--line-strong);border-radius:var(--r-lg)}
.rsend .sheet-head,.rsend .sheet-foot{flex:none}
.rsend .sheet-foot{flex-wrap:wrap;padding:12px 20px}
.rsend .field,.rsend-drafts{margin-top:var(--sp-3)}
.rsend-drafts summary{width:fit-content;cursor:pointer;line-height:1.6}
.rsend-drafts .field{display:block}
.rsend-drafts .ta{font-weight:400}
.rsend-error{margin-top:var(--sp-3);overflow-wrap:anywhere}
.rsend-error[hidden]{display:none}
/* Keep the revision and point together without squeezing the author or timestamp. */
[data-review="${ROUND_REVIEW_ID}"] .reply-head{
  flex-wrap:wrap;gap:2px 4px;word-break:normal;white-space:nowrap;
  .grow{display:none}
  .st{padding-inline:5px}
  .reply-time{margin-left:auto}
  .reply-ref{order:1;flex-basis:100%;white-space:normal}
}
.rv-draft{display:none}
.rv-panel.min .rv-draft{display:block;line-height:1.1;font-size:var(--fs-small);color:var(--text)}
.rsend-unmarked{margin:var(--sp-2) 0 0;line-height:1.5}
.rsend-sum{display:flex;flex-wrap:wrap;gap:6px;margin:var(--sp-2) 0 var(--sp-1)}
.rsend-sum:empty{display:none}
.rsend-sum .pill b{font-weight:600;color:var(--text)}
/* A review note keeps the drawing and its first point in view together. */
.round-note .round-name{display:flex;align-items:center;gap:10px;flex:0 1 280px;min-width:140px}
.round-note .round-name .field-label{margin:0}
.round-note .round-name .name-input{min-width:0;height:32px;font-size:var(--fs-ui);font-weight:400}
.round-note .sscroll>.sec{display:flex;flex-direction:column;align-items:stretch;gap:12px;border:0;padding:14px}
.round-note .sscroll>.sec>.btn{align-self:flex-start}
.round-note .pt{padding:10px}
.round-note .pt-body{margin-left:0}
.round-note .pt-ta{min-height:74px;font-size:var(--fs-read)}
.round-note .pt-nomark{padding-left:4px}
.round-note .kshape{display:none}
.round-note .kindbtn{padding:0 6px}
.round-note .tools [data-kind=keep][aria-pressed=true]{box-shadow:inset 0 0 0 1.5px var(--acc);background:linear-gradient(var(--acc-soft),var(--acc-soft)),var(--surface-1)}
.round-note .frame-state{position:absolute;max-width:80%;text-align:center;color:var(--muted)}
.round-note .serr{flex:none;max-height:clamp(64px,22dvh,160px);overflow:auto;overflow-wrap:anywhere;margin:4px 12px 8px;padding:1px}
.round-note .sside>[role=status]:not(.sr){flex:none;padding:6px 14px 10px;color:var(--accent-text);font-size:var(--fs-ui)}
.rv-reference .tag::before{content:"Reference · "}
.rv-reference .tag{background:var(--tag);outline:1px solid var(--line-strong)}
.rv-back{margin-left:auto}
.rv-resume{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px;text-align:left;align-items:center;padding:8px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface);color:var(--text)}
.rv-resume:hover{border-color:var(--accent-line)}
.rv-resume span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--muted)}
.rv-resume img{grid-column:1/-1;width:100%;max-height:22dvh;aspect-ratio:16/9;object-fit:contain;background:var(--stage);border-radius:var(--r-md)}
@media (min-width:620px) and (max-width:900px) and (orientation:landscape){
.snap.round-note{grid-template-columns:minmax(0,1fr) clamp(276px,40vw,320px);grid-template-rows:auto minmax(0,1fr);grid-template-areas:"shead shead" "sstage sside"}
.round-note .sside{max-height:none;border-left:1px solid var(--line);border-top:0}
}
@media (max-width:900px),(max-height:560px){
.round-note .shead{height:46px;gap:8px;padding:0 10px}
.round-note .sstage>.tools{height:42px;gap:6px;padding-inline:8px}
.round-note .sscroll>.sec{gap:8px;padding:10px}
.round-note .pt{gap:6px;padding:7px 8px}
.round-note .pt-ta{min-height:52px;font-size:var(--fs-ui);max-height:36dvh;padding:6px 8px}
.round-note .pt-body{gap:6px}
.round-note .sfoot{padding:8px 10px}
.round-note .sfoot .kbd{display:none}
.round-note .callout{padding:6px 8px}
.round-note .sside>[role=status]:not(.sr){padding:4px 10px}
}
@media (max-width:790px){
.round-note .tools .slbl,.round-note .tools .sthis,.round-note .hint{display:none}
.round-note .tools .seg-btn{padding-inline:8px}
.round-note .pt-head{gap:2px}
}
@media (max-width:600px){
.round-note .shead .card-ico,.round-note .shead .st-sub{display:none}
.round-note .shead h2{flex:none;max-width:52%;overflow:hidden;text-overflow:ellipsis}
.round-note .round-name{flex-basis:min(42vw,166px);min-width:94px;gap:6px}
.round-note .round-name .name-input{padding-inline:5px}
.round-note .tools .seg-btn{padding-inline:6px}
.rv-back .kbd{display:none}
}
@media (max-width:385px){
.round-note .sstage>.tools{gap:3px;padding-inline:5px}
.round-note .tools .seg-btn{padding-inline:5px}
.round-note .tools .tsep{display:none}
}
@media (forced-colors:active){
.round-note .tools .seg-btn[aria-pressed=true],.round-note .pt.sel{outline:2px solid Highlight;outline-offset:-2px}
}
@media (max-width:900px){
.vseg{flex:1 1 auto;margin-left:0}
.vseg .btn{flex:1 1 0;min-width:0;padding:0 10px}
.vseg .kbd{display:none}
}
[data-review="${ROUND_REVIEW_ID}"] .rv-titles{min-height:22px}
.rv-verdict{display:grid;align-items:center;margin-left:auto}
.rv-verdict>.vseg,.rv-verdict>.rv-back{grid-area:1/1}
@media (max-width:900px){
.rv-verdict{flex:1 1 auto;min-width:0;margin-left:0}
.rv-verdict>.vseg{min-width:0}
}
/* A short window can lose the entire stage to the controls. Let a busy round scroll, keeping a note on the viewport. */
@media (max-width:900px) and (max-height:820px),(max-height:480px){
.app.review[data-review="${ROUND_REVIEW_ID}"]{overflow-y:auto}
[data-review="${ROUND_REVIEW_ID}"]>.rv-tools{height:var(--tools-h)}
[data-review="${ROUND_REVIEW_ID}"]>.rv-main{overflow-y:auto}
[data-review="${ROUND_REVIEW_ID}"] .rv-pic{min-height:128px}
[data-review="${ROUND_REVIEW_ID}"] .rv-pic:focus-visible{outline:2px solid var(--focus);outline-offset:-3px}
[data-review="${ROUND_REVIEW_ID}"]>.snap{position:fixed}
.app.review[data-review="${ROUND_REVIEW_ID}"]:has(>.snap:not([hidden])){overflow:hidden}
}
@media (min-width:901px) and (max-height:480px){
.app.review[data-review="${ROUND_REVIEW_ID}"]{grid-template-rows:var(--top-h) max-content minmax(156px,1fr) auto}
}
@media (max-width:900px) and (max-height:820px){
.app.review[data-review="${ROUND_REVIEW_ID}"]{grid-template-rows:auto max-content minmax(150px,1fr) max-content max-content max-content}
[data-review="${ROUND_REVIEW_ID}"]>.rv-panel:not(.min){min-height:142px}
}
/* At desktop zoom, keep the item tall. The Note action shares a row with the comparison modes. */
@media (min-width:550px) and (max-width:900px) and (max-height:680px){
.app.review[data-review="${ROUND_REVIEW_ID}"]:not(.no-panel){
  --top-h:46px;--tools-h:44px;--act-h:46px;--strip-w:100px;--panel-w:178px;
  grid-template-columns:var(--strip-w) minmax(0,1fr) var(--panel-w);
  grid-template-rows:auto max-content minmax(132px,1fr) max-content;overflow:auto;
  grid-template-areas:"top top top" "tools tools panel" "strip stage stage" "act act act";
  &:has(.rv-panel:not(.min)),&.no-tools{--panel-w:clamp(210px,34vw,276px);grid-template-areas:"top top top" "tools tools panel" "strip stage panel" "act act act"}
  &.no-tools:has(.rv-panel.min){--panel-w:116px}
  &.no-tools .rv-panel.min{grid-row:2/4;flex-direction:column;justify-content:flex-start;padding-top:4px}
  &.no-tools .rv-panel.min>.insp-toggle{flex:none;min-width:100%;justify-content:center}
  &.no-strip{--strip-w:0px}
  .rv-top{grid-template-columns:minmax(0,1fr) auto auto;grid-template-rows:var(--top-h);gap:6px}
  .rv-top .top-actions{grid-column:3}
  .rv-pills{grid-column:2;grid-row:1;padding:0}
  .rv-pills>:not(:nth-child(2)){display:none}
  .rv-tools{gap:6px;padding:0 7px}
  .rv-tools:has(.rv-with:not([hidden])) .seg-btn>span{display:none}
  .rv-sel{min-width:0;max-width:100%}
  .rv-tools .seg-btn{padding-inline:7px}
  &:not(.no-strip) .rstrip{display:block;overflow:auto;border-top:0;border-right:1px solid var(--line);padding:0 8px 6px}
  .rthumbs,.rgroup{flex-direction:column;align-items:stretch;gap:6px}
  .rthumb{width:100%;height:auto}
  .rround{position:sticky;height:26px;writing-mode:horizontal-tb;transform:none;padding:0 4px;margin:0 -4px;background:var(--chrome)}
  .rv-panel{height:auto;min-height:0;border-top:0;border-left:1px solid var(--line)}
  .rv-panel.min{flex-direction:row;align-items:center;border-bottom:1px solid var(--line)}
  .rv-panel.min>.insp-toggle{flex:1;width:auto;padding:0 6px;gap:4px;min-width:0}
  .rv-panel.min>.insp-toggle>.ic:first-child{display:none}
  .rv-panel.min>.rv-panel-foot[inert]{display:none}
  .rv-panel.min>.rv-panel-foot{padding:0 6px}
  .rv-panel.min .rv-panel-foot .btn{height:32px;padding:0 8px}
  .rv-panel-scroll{min-height:0}
  .rv-panel-foot{padding:6px}
  .rv-panel .insp-toggle{height:36px;min-height:36px}
  .rv-panel .insp-toggle .ic.chev{transform:rotate(180deg)}
  .rv-panel.min .insp-toggle .ic.chev{transform:none}
  .rv-panel.min>.rv-panel-foot .kbd{display:none}
  .rv-panel .nlist{padding:8px}
  .rv-act{padding:5px 8px;gap:6px 10px}
  .rv-titles{flex:1 1 100px}
  .rv-sub{display:none}
  .rv-keep{flex-wrap:nowrap;padding:0}
  .rv-keep .chips{flex-wrap:nowrap;overflow-x:auto;padding:3px 2px}
  .rv-keep .chip{padding-inline:8px}
}
}
@media (pointer:coarse) and (max-height:680px){
[data-review="${ROUND_REVIEW_ID}"]>.rv-tools :is(.seg-btn,.rv-sel){min-height:36px}
}
@media (forced-colors:active){
[data-review="${ROUND_REVIEW_ID}"] :is(.rthumb[aria-current=true],.seg-btn[aria-pressed=true],.vseg [aria-pressed=true],.rv-keep [aria-pressed=true]){border:2px solid Highlight}
[data-review="${ROUND_REVIEW_ID}"] :is(.rthumb,.seg-btn,.vseg .btn,.rv-keep .chip):focus-visible{outline:2px dashed CanvasText;outline-offset:0}
}
@media (max-width:549px) and (max-height:820px){
.app.review[data-review="${ROUND_REVIEW_ID}"]{
  .rv-panel{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto minmax(0,1fr);height:clamp(168px,29dvh,212px)}
  .rv-panel.min{height:auto}
  .rv-panel .insp-toggle{grid-area:1/1;min-height:46px;border-bottom:0}
  .rv-panel-scroll{grid-area:2/1/3/-1;border-top:1px solid var(--line)}
  .rv-panel>.rv-panel-foot{grid-area:1/2;padding:4px 8px;border-top:0}
  .rv-panel-foot .kbd{display:none}
  .rv-keep .chips{display:contents}
  .rv-keep{gap:6px}
  .rv-keep .chip{padding-inline:8px}
  .rthumb{height:50px}
}
}
</style>`;

registerReviewKind('round', { data: roundData, files: roundFiles, render: roundView, uses: { stamp: roundStamp }, onSubmit: roundSubmit, css: ROUND_CSS });
