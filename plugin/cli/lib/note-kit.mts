// The note kit: the note editor, a note's marks and a note's card with its thread, shared by the Play window
// (./play-page.mts) and a review in the Home page (./review-page.mts). A note is a name and points; each point has tags
// ("what it is about"), words and maybe a mark on the picture (a box, a pen line or a pin; change this or keep this).
// Marks are numbered as their points, in the points' order. `NOTE_CSS` is the styles; `noteKit` is browser code
// (./note-kit.page.mjs, typed by ./note-kit.page.d.mts), sent as source text inside a page's one script and run with
// the review kit and what the page gives it (`host`).
import { noteStatus } from './play.mts';
import { isRecord } from './guards.mts';
import type { editorNoteInput, PlayNote } from './play.mts';
import { MARK_INK } from './play-review.mts';
import { noteRecording } from './play-recording.mts';
import { CHECKER, TOKENS } from './ui-kit.mts';
import { noteKit } from './note-kit.page.mjs';
import type { NoteView } from './note-kit.page.mjs';

export { noteKit };
export type { NoteKitFn, NoteKit, NoteHost, NoteView, NoteViewMark, NoteSnap, NoteSubject, NoteMark, NotePoint, NoteOpen, NoteOpenPoint } from './note-kit.page.mjs';

/** The dark theme's tokens as declarations, for what is night in both themes: a top bar and the editor's head. */
export const NIGHT = Object.entries(TOKENS.dark).map(([k, v]) => `--${k}:${v}`).join(';');

/** The editor over the page, its points, a note's card and its thread. */
export const NOTE_CSS = `<style>
.spin{width:12px;height:12px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:spin .8s linear infinite;flex:none}
.nlist{display:flex;flex-direction:column;gap:10px;padding:12px}
.ncard{display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface)}
.ncard.fresh{animation:fresh 1.4s ease-out}
@keyframes fresh{from{box-shadow:0 0 0 1px var(--accent-line),0 0 0 4px var(--accent-soft)}}
.ncard-top{display:flex;align-items:flex-start;gap:7px;min-width:0}
.ncard-time{margin-left:auto;color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums;white-space:nowrap}
.nthumb{display:block;width:100%;aspect-ratio:16/9;object-fit:contain;border-radius:var(--r-md);background:#000}
.ntext{color:var(--text);white-space:pre-wrap;word-break:break-word;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.nfile{display:flex;align-items:center;gap:6px;color:var(--muted);font-size:var(--fs-small);min-width:0}
.nfile span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st{display:inline-flex;align-items:center;gap:5px;flex:none;height:22px;padding:0 10px;border-radius:var(--r-pill);background:var(--surface-1);box-shadow:inset 0 0 0 1px var(--line);color:var(--muted);font-size:var(--fs-small);font-weight:600;white-space:nowrap}
.st.s-seen{background:linear-gradient(var(--info-soft),var(--info-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--info-line);color:var(--info)}
.st.s-working{background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--edt-line);color:var(--edt)}
.st.s-fixed{background:linear-gradient(var(--acc-soft),var(--acc-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--acc-line);color:var(--acc)}
.st.s-wontfix{background:transparent;box-shadow:inset 0 0 0 1px var(--line-strong)}
.st.s-question{background:linear-gradient(var(--tgt-soft),var(--tgt-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--tgt-line);color:var(--tgt)}
.tagp{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:var(--r-sm);background:var(--well);box-shadow:inset 0 0 0 1px var(--line);font-size:var(--fs-small);font-weight:600;color:var(--muted)}
.reply{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border-radius:var(--r-md);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);font-size:var(--fs-ui);white-space:pre-wrap;word-break:break-word}
.reply .ic{color:var(--accent-text);margin-top:1px}
.snap{position:absolute;inset:0;z-index:40;display:grid;grid-template-columns:minmax(0,1fr) var(--panel-w);grid-template-rows:auto minmax(0,1fr);grid-template-areas:"shead shead" "sstage sside";background:var(--chrome)}
.snap[hidden]{display:none}
.shead{grid-area:shead;position:relative;display:flex;align-items:center;gap:12px;height:var(--top-h);padding:0 var(--sp-3) 0 var(--sp-4);min-width:0;color-scheme:dark;${NIGHT};background:var(--bar-bg);color:var(--bar-text)}
.shead::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--strip)}
.shead h2{font:700 var(--fs-read)/1.2 var(--font-brand);white-space:nowrap;color:var(--bar-strong)}
.shead .st-sub{overflow:hidden;text-overflow:ellipsis}
.sstage{grid-area:sstage;position:relative;min-height:0;display:flex;flex-direction:column;background:var(--stage)}
.spic{position:relative;flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center;padding:18px;overflow:hidden}
.spic-in{position:relative;line-height:0;box-shadow:var(--shadow-md),0 0 0 1px var(--pane-line);${CHECKER(16)}}
.spic-in img{display:block;user-select:none;-webkit-user-drag:none;pointer-events:none}
.spic-in svg{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:crosshair}
.spic-none{display:flex;flex-direction:column;align-items:center;gap:10px;max-width:420px;text-align:center;color:var(--muted)}
.sside{grid-area:sside;min-height:0;display:flex;flex-direction:column;border-left:1px solid var(--line);background:var(--chrome)}
.sscroll{flex:1 1 auto;min-height:0;overflow:auto}
.name-input{height:38px;font-size:var(--fs-read);font-weight:600}
.pts{display:flex;flex-direction:column;gap:8px}
.pt{position:relative;display:flex;flex-direction:column;gap:8px;padding:9px 10px 10px 6px;border-radius:var(--r-lg);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);transition:box-shadow var(--t-fast) var(--ease)}
.pt.sel{box-shadow:inset 0 0 0 1.5px var(--accent-line),0 0 0 3px var(--accent-soft)}
.pt.dragging{z-index:5;box-shadow:var(--pop),inset 0 0 0 1.5px var(--accent-line);opacity:.96}
.pt.drop-before::before,.pt.drop-after::after{content:"";position:absolute;left:6px;right:6px;height:3px;border-radius:var(--r-sm);background:var(--accent-text)}
.pt.drop-before::before{top:-6px}.pt.drop-after::after{bottom:-6px}
.pt-head{display:flex;align-items:center;gap:4px;min-width:0}
.pt-head .btn-icon{flex:none;width:26px;min-height:26px;height:26px}
.pt-head .grow{min-width:4px}
.pt-head .btn:disabled{opacity:.3}
.grip{display:grid;place-items:center;width:16px;height:26px;color:var(--faint);cursor:grab;touch-action:none;flex:none}
.grip:active{cursor:grabbing}
.pt-body{display:flex;flex-direction:column;gap:8px;min-width:0;margin-left:22px}
.chips.sm .chip{min-height:24px;padding:2px 9px;font-size:var(--fs-small)}
.pt-ta{min-height:46px;width:100%}
.mbadge{flex:none;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;color:#fff;font:600 var(--fs-micro)/1 var(--font)}
.mbadge.keep{color:${MARK_INK.onKeep}}
.mbadge.none{background:var(--raised);color:var(--muted);box-shadow:inset 0 0 0 1px var(--line-strong)}
.mbadge.sm{width:19px;height:19px;font-size:var(--fs-micro)}
.kindbtn{flex:0 1 auto;min-width:0;height:24px;padding:0 8px;border-radius:var(--r-md);background:var(--well);box-shadow:inset 0 0 0 1px var(--line);font-size:var(--fs-small);font-weight:600;line-height:24px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kindbtn:hover{box-shadow:inset 0 0 0 1px var(--line-strong)}
.kshape{color:var(--muted);font-weight:400}
.pt-nomark{color:var(--muted);font-size:var(--fs-small);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.ncard-name{flex:1;min-width:0;margin-top:2px;font-weight:600;line-height:1.3;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:normal}
.ncard-meta{display:flex;align-items:center;gap:6px;margin-top:-3px;color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums}
.ncard-meta .btn-icon{width:24px;min-height:24px;height:24px;border-radius:var(--r-md)}
.nthumb-btn{display:block;width:100%;padding:0;border-radius:var(--r-md)}
.npts{display:flex;flex-direction:column;gap:7px}
.npt{display:flex;gap:8px;align-items:flex-start}
.npt .mbadge{margin-top:1px}
.npt-body{min-width:0;display:flex;flex-direction:column;gap:4px}
.npt-tags{display:flex;flex-wrap:wrap;gap:4px}
.npt-tags .tagp{height:20px;padding:0 6px;font-size:var(--fs-small)}
.ntext.faint{color:var(--muted)}
.thread{display:flex;flex-direction:column;gap:6px}
.reply-body{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.reply-head{display:flex;align-items:center;gap:6px;font-size:var(--fs-small);color:var(--muted)}
.reply-head b{color:var(--text)}
.reply-head .st{height:20px;padding:0 8px}
.reply-ref{color:var(--accent-text);font-weight:600}
.reply-time{color:var(--muted);font-variant-numeric:tabular-nums}
.sfoot{flex:none;display:flex;align-items:center;gap:8px;padding:14px 18px;border-top:1px solid var(--line-soft);background:var(--chrome)}
.serr{margin:12px 18px 0}
/* the composer the same on every page: its field labels as small capitals; its hint one line beside the tools, cut
   with an ellipsis (its whole in the tooltip), never under the side column */
.snap .field-label{font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.snap .sstage>.tools>.hint{flex:0 1 auto;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
@media (max-width:900px){
.snap{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) auto;grid-template-areas:"shead" "sstage" "sside"}
.sside{max-height:46vh;border-left:0;border-top:1px solid var(--line)}
}
.snap .sstage>.tools{overflow-x:auto;scrollbar-width:none}
.snap .sstage>.tools::-webkit-scrollbar{display:none}
@media (max-width:520px){.snap .slbl,.snap .sthis{display:none}.snap .sstage>.tools{gap:6px}}
</style>`;

/**
 * A note as a page lists and edits it (the page serves its pictures: the frame with its marks, and the clean frame);
 * `rev` busts the browser's cache after an edit redraws the marks.
 */
export function noteSummary(note: PlayNote) {
  return {
    n: note.n,
    name: note.name ?? '',
    named: note.named !== false,
    rev: note.rev ?? 1,
    sentAt: note.sentAt,
    editedAt: note.editedAt ?? null,
    status: noteStatus(note),
    // a hand-over gave the agent some version of it: a deletion is told to the agent (its status reads sent again after an edit)
    handed: Boolean(note.delivered),
    items: (note.items ?? []).map((it) => ({ tags: it.tags ?? [], text: it.text ?? '', ...(it.mark ? { mark: { kind: it.mark.kind, shape: it.mark.shape, box: it.mark.box, ...(it.mark.points ? { points: it.mark.points } : {}), ...(it.mark.shape === 'pin' ? { at: [it.mark.box[0], it.mark.box[1]] } : {}) } } : {}) })),
    image: Boolean(note.marked || note.frame),
    frame: Boolean(note.frame),
    size: note.size ?? null,
    subject: note.subject ?? null,
    thread: (note.thread ?? []).map((m) => ({ at: m.at, status: m.status ?? null, say: m.say ?? '', item: m.item ?? null, rev: m.rev ?? 1, ...(isRecord(m.proposal) ? { proposal: m.proposal } : {}) })),
    // changes and files: written together, only as editorNoteInput's lists (play.mts:1111, through play-page.mts:629), not
    // checked here
    // the note's input recording status (play-recording.mts): a playtest window shows a chip for an available one
    recording: noteRecording(note.recording)?.status ?? null,
    edit: Array.isArray(note.changes) || Array.isArray(note.files) ? { changes: ((note.changes ?? []) as ReturnType<typeof editorNoteInput>['changes']).length, files: ((note.files ?? []) as ReturnType<typeof editorNoteInput>['files']).map((f) => f.path) } : null,
  };
}

// noteSummary's result is a NoteView: the page's code reads it as one. Its fields' types wait on PlayNote's (play.mts
// holds items, changes and files as unknown), so this pins the field names both ways for now.
type Pin<T extends true> = T;
type _NoteViewFields = Pin<[keyof ReturnType<typeof noteSummary>] extends [keyof NoteView] ? ([keyof NoteView] extends [keyof ReturnType<typeof noteSummary>] ? true : false) : false>;
