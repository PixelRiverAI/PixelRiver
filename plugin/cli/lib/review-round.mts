// The round: the kind of review (./review-page.mts) in which the owner marks the items of a look review: per item a
// check (almost perfect), an X (not this, with what to keep all the same) or nothing, notes with marks on the items,
// then Send round. It reads and writes the stores of ./play-review.mts (the review session with its rounds, items,
// looks, sends and the agent's summaries) and the session's notes (./play.mts). Its place in the Home page is
// `#/review/target-images`: the game's newest look review. A second `pixelriver targets review` adds a round to the
// same review, and the open page shows it. Once a look is locked after the newest round, the review is read-only.
import { statSync } from 'node:fs';
import path from 'node:path';
import { readTargets } from './game-targets.mts';
import { field, isRecord } from './guards.mts';
import { noteSummary } from './note-kit.mts';
import { toPosix } from './paths.mts';
import { deleteNote, listNotes, MAX_NOTE_ITEMS, MAX_NOTE_NAME, MAX_NOTE_TEXT, parseEditForm, parseNoteForm, readNote, sessionDir, updateNote, writeNote } from './play.mts';
import {
  KEEP_ASPECTS, LOOK_MARKS, MARK_INK, MAX_REVIEW_FRAMES, MAX_REVIEW_IMAGES, MAX_SEND_NOTE, newestReview, readLooks, readSends, readSummaries, REVIEW_FILE_BASE, REVIEW_FRAME_BASE, REVIEW_TAGS, reviewImages,
  SAMPLE_GROUNDS, writeLook, writeSend,
} from './play-review.mts';
import type { ReviewImage, ReviewSession } from './play-review.mts';
import { REVIEW_FILES_FROM, registerReviewKind } from './review-page.mts';
import { roundView } from './review-round.page.mjs';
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
    return { ...common, where: 'Target images', making: { have }, session: null, scope: null, rounds: [], images: [], looks: {}, sends: [], sentAt: null, lastSend: null, summaries: [], notes: [], locked: null, ended: false, target };
  }
  const all = reviewImages(root, session.id);
  const items = all.filter(servable);
  const sends = readSends(root, session.id);
  const latest = session.review.rounds?.at(-1) ?? null;
  const mine = latest ? items.filter((im) => im.round === latest.r) : items;
  // a round of one item is named by the item (or by what the round is of): Home's row for it reads "Mark it"
  const name = mine.length === 1 ? mine[0].title ?? latest?.scope ?? session.review.scope ?? 'One item' : mine.every((im) => (im.kind ?? 'image') === 'image') ? 'Target images' : 'Target items';
  const locked = lockLine(root, session, all) ?? (session.ended ? 'This round has ended. Your agent has your marks.' : null);
  return {
    ...common,
    where: items.length === 1 || !latest ? name : `${name} · round ${latest.r}`,
    making: null,
    session: session.id,
    scope: session.review.scope ?? null,
    rounds: (session.review.rounds ?? []).map((r) => ({ r: r.r, at: r.at ?? null, scope: r.scope ?? null, images: Array.isArray(r.images) ? r.images : [] })),
    images: items.map(itemSummary),
    looks: readLooks(root, session.id),
    sends: sends.map((s) => s.k),
    sentAt: sends.at(-1)?.at ?? null,
    // what the last send sent (each note's revision, each look): the page counts what changed since
    lastSend: sends.length ? { at: sends.at(-1)!.at, notes: sends.at(-1)!.seen?.notes ?? null, looks: sends.at(-1)!.seen?.looks ?? null } : null,
    summaries: readSummaries(root, session.id).map((s) => ({ r: s.r, text: typeof s.text === 'string' ? s.text : '', at: s.at ?? null })),
    notes: listNotes(root, session.id).map(noteSummary),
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
  const key = filesKey(dir);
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
  const session = reviewOf(root);
  const refuse = (error: string) => ({ json: { ok: false, error } });
  if (!session || form.get('review') !== ROUND_REVIEW_ID) return refuse('This round is no longer here. Go back to Home.');
  if (session.ended) return refuse('This round has ended.');
  if (lockLine(root, session, reviewImages(root, session.id))) return refuse('This round is locked: the look is picked.');
  // whatever this send writes (a note, an edit, a deletion) shows in the files list at once
  filesCache.delete(session.id);
  const id = session.id;
  const action = form.get('action');
  if (action === 'note') {
    // a note keeps where in its item it is (subject.at: the frame, time, range, view or lines)
    const parsed = parseNoteForm(form, { tags: REVIEW_TAGS, anchors: true });
    if (parsed.error) return refuse(parsed.error);
    return { json: { ok: true, note: noteSummary(writeNote(root, id, parsed.input)) } };
  }
  if (action === 'update' || action === 'delete') {
    const n = Number(form.get('n'));
    const note = Number.isSafeInteger(n) && n > 0 ? readNote(root, id, n) : null;
    if (!note || note.deleted) return refuse('That note is gone.');
    if (action === 'delete') return { json: { ok: true, deleted: deleteNote(root, id, n).n } };
    const parsed = parseEditForm(form, { tags: REVIEW_TAGS });
    if (parsed.error) return refuse(parsed.error);
    if (!parsed.input.items.some((it) => it.text || it.mark) && !note.subject) return refuse('Write what you noticed (or mark the snapshot) first.');
    return { json: { ok: true, note: noteSummary(updateNote(root, id, n, parsed.input)) } };
  }
  if (action === 'send') {
    const send = writeSend(root, id, { note: String(form.get('note') ?? '') });
    return { json: { ok: true, send: { k: send.k, at: send.at, seen: send.seen }, round: session.review.rounds?.at(-1)?.r ?? null } };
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
type RoundKnown = 'tags' | 'keep' | 'ink' | 'grounds' | 'limits' | 'base' | 'where' | 'making' | 'session' | 'sends' | 'locked' | 'ended' | 'target';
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
.rsum-text{color:var(--text);font-size:var(--fs-ui);line-height:1.5;white-space:pre-wrap;word-break:break-word}
.rsum-text.clamp{display:-webkit-box;-webkit-line-clamp:8;-webkit-box-orient:vertical;overflow:hidden}
.rsum .linkbtn{align-self:flex-start;margin:-4px 0 -2px -6px}
.rsend-unmarked{margin:var(--sp-3) 0 0;font-size:var(--fs-read);line-height:1.5}
.rsend-sum{display:flex;flex-wrap:wrap;gap:6px;margin:var(--sp-3) 0 var(--sp-1)}
.rsend-sum:empty{display:none}
.rsend-sum .pill b{font-weight:600;color:var(--text)}
@media (max-width:900px){
.vseg{flex:1 1 auto;margin-left:0}
.vseg .btn{flex:1 1 0;min-width:0;padding:0 10px}
.vseg .kbd{display:none}
}
</style>`;

registerReviewKind('round', { data: roundData, files: roundFiles, render: roundView, onSubmit: roundSubmit, css: ROUND_CSS });
