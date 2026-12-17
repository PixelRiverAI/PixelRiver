// The notes panel: the right panel a page with notes shows beside its stage (the Play window's, ./play-page.mts), the
// same on every such page: the tab row, the panes, the foot with Note, the notes list in the order they last moved, the
// banner while no session of the agent listens, the empty state and a note's card. `notesPanel` is browser code
// (./notes-panel.page.mjs, typed by ./notes-panel.page.d.mts), sent as source text inside a page's one script and run
// with the review kit; `NOTES_PANEL_CSS` is its styles, which build on the note kit's card (`NOTE_CSS`, ./note-kit.mts):
// a page carries both.
import { notesPanel } from './notes-panel.page.mjs';

export { notesPanel };
export type { NotesPanel, NotesPanelFn, NotesPanelCard, NotesPanelTab, NotesPanelState, NotesPanelReply, NotesPanelPoint, NotesPanelShell } from './notes-panel.page.mjs';

/**
 * The panel's styles. One set of numbers holds its rhythm: the panel's edge (the tab row, the banner, the cards and the
 * foot sit on it; a page may set it to its own right edge), the foot's height, a card's padding, its two columns (the number column, as wide as a note's number, and the text
 * column after a gutter), the gap between a card's parts and the gap between cards (the edge again).
 */
export const NOTES_PANEL_CSS = `<style>
.npanel,.np-card{--np-edge:12px;--np-foot-y:12px;--np-pad:12px;--np-col:22px;--np-gutter:8px;--np-gap:10px;--np-stack:var(--np-edge);--np-pill-h:22px;--np-act:24px;--np-tabs-h:32px;--np-text:calc(var(--np-col) + var(--np-gutter))}
/* the bench's panel sections sit on the same edge as the notes (its --bn-sec-x read from here, one value for both) */
.bn-panel.npanel{--bn-sec-x:var(--np-edge)}
/* the panel: the tab bar as high as the tools row beside it, the panes (each scrolls on its own), the foot */
.insp.npanel{display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden}
.npanel>.itabs,.npanel>.insp-foot{flex:none}
.npanel>.itabs{display:flex;flex-direction:column;background:var(--chrome);border-bottom:1px solid var(--line)}
.npanel .ptabs{display:flex;gap:2px;height:var(--np-tabs-h);margin:calc((var(--tools-h) - 1px - var(--np-tabs-h)) / 2) var(--np-edge);padding:2px;border-radius:var(--r-md);background:var(--well);box-shadow:inset 0 0 0 1px var(--line)}
.npanel .ptab{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex:1 1 0;min-width:0;height:100%;padding:0 8px;border-radius:var(--r-sm);color:var(--muted);font-size:var(--fs-ui);font-weight:600;white-space:nowrap;cursor:pointer;transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.npanel .ptab:hover{color:var(--text)}
.npanel .ptab[aria-selected="true"]{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.npanel .ptab-n{color:var(--muted);font-weight:400;font-variant-numeric:tabular-nums}
.npanel .ptab .sbadge+.sbadge{margin-left:-3px}
/* a badge: accent = replies not read yet, amber = changes not kept, red = problems, a dot = new */
.sbadge{display:inline-block;min-width:15px;height:15px;padding:0 4px;border-radius:var(--r-pill);background:var(--accent);color:var(--accent-ink);font:600 var(--fs-micro)/15px var(--font);font-variant-numeric:tabular-nums;text-align:center;pointer-events:none}
.sbadge.edt{background:var(--edt);color:var(--edt-ink)}
.sbadge.rej{background:var(--rej-fill);color:var(--rej-ink)}
.sbadge.dot{min-width:0;width:7px;height:7px;padding:0;background:var(--accent-text)}
.npanel>.ipane{flex:1 1 auto;min-height:0;overflow:auto}
.npanel>.ipane[hidden],.npanel>.insp-foot[hidden]{display:none}
.npanel>.insp-foot{display:flex;align-items:center;gap:var(--sp-2);padding:var(--np-foot-y) var(--np-edge);border-top:1px solid var(--line);background:var(--chrome)}
.npanel>.insp-foot .btn{flex:1 1 auto}
.npanel>.insp-foot .kbd{margin-left:2px}
/* the list: the banner and the cards on the panel's edge, as far apart as they are from it */
.npanel .nlist{gap:var(--np-stack);padding:var(--np-edge)}
.nunheard{flex-direction:column;align-items:stretch;gap:0;margin:var(--np-edge) var(--np-edge) 0;padding:0}
.nunheard-line{display:flex;align-items:center;gap:var(--np-gutter);width:100%;min-height:36px;margin:0;padding:0 10px 0 var(--np-pad);border-radius:inherit;text-align:left;cursor:pointer}
.nunheard-line b{flex:1 1 auto;min-width:0}
.nunheard-line .ic{flex:none;margin:0;color:var(--edt)}
.nunheard-line .ic.chev{color:var(--muted);transition:transform var(--t-base) var(--ease)}
.nunheard-line[aria-expanded="true"] .ic.chev{transform:rotate(180deg)}
.nunheard-line:hover .ic.chev{color:var(--text)}
.nunheard-help{margin:0;padding:0 var(--np-pad) 10px calc(var(--np-pad) + 15px + var(--np-gutter));color:var(--text);text-wrap:pretty}
.nunheard-say{display:flex;flex-wrap:wrap;align-items:center;gap:4px var(--sp-2);margin:0;padding:0 10px 10px calc(var(--np-pad) + 15px + var(--np-gutter));color:var(--text)}
.nunheard-phrase{font-weight:600}
.nunheard-copy{flex:none;margin-left:auto}
/* before the first note: a picture mark, what a note is, the keys */
.npanel .nfirst{display:flex;flex-direction:column;align-items:flex-start;gap:var(--sp-3);padding:var(--np-edge)}
.nfirst .card-ico{width:44px;height:44px;border-radius:var(--r-lg);color:var(--accent-text)}
.nfirst-say{margin:0;color:var(--text);font-size:var(--fs-read);line-height:1.5;text-wrap:pretty}
.nfirst-keys{display:flex;flex-wrap:wrap;align-items:center;gap:6px var(--sp-3);margin:0;color:var(--muted);font-size:var(--fs-small)}
.nfirst-keys span{display:inline-flex;align-items:center;gap:6px}
/* a card: the number column and the text column, the pill and the actions on the right edge */
.ncard.np-card{gap:var(--np-gap);padding:var(--np-pad)}
/* the head: the number and the pill as high as each other, the name's first line centred on them */
.np-card>.ncard-top{display:grid;grid-template-columns:var(--np-col) minmax(0,1fr) auto;column-gap:var(--np-gutter);row-gap:2px;align-items:start;min-width:0}
.np-card>.ncard-top>.num{min-width:var(--np-col);padding:0 3px;justify-self:start}
.np-card>.ncard-top>.st{height:var(--np-pill-h)}
.np-card .ncard-name{margin:calc((var(--np-pill-h) - 1.3em) / 2) 0 0;line-height:1.3}
.np-card .ncard-meta{grid-column:2/-1;display:flex;align-items:center;gap:2px;min-width:0;height:var(--np-act);margin:0}
.np-card .nmeta{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.np-card .ncard-meta .btn-icon{flex:none;width:var(--np-act);min-height:var(--np-act);height:var(--np-act)}
/* the last action's icon, not its button, meets the right edge, as the pill's edge does */
.np-card .ncard-meta .btn-icon:last-child{margin-right:-5px}
.np-card .nthumb{aspect-ratio:16/9}
.np-card .nthumb-btn{display:block;width:100%;padding:0;border-radius:var(--r-md)}
.np-card>.nfile{display:grid;grid-template-columns:var(--np-col) minmax(0,1fr);column-gap:var(--np-gutter);align-items:center}
.np-card>.nfile>.ic{justify-self:center}
.np-card .npts{gap:8px;margin:0;padding:0;list-style:none}
.np-card .npt{display:grid;grid-template-columns:var(--np-col) minmax(0,1fr);column-gap:var(--np-gutter);align-items:baseline}
.np-card .npt>.mbadge{width:var(--np-col);height:var(--np-col);margin:0}
.np-card .npt-body{gap:6px}
.np-card .npt-tags .tagp{height:var(--np-pill-h);padding:0 8px}
.np-card .ntext{margin:0}
.np-card>.nwords{margin:0 0 0 var(--np-text)}
.np-card .thread{gap:6px}
.np-card .reply{display:grid;grid-template-columns:var(--np-col) minmax(0,1fr);column-gap:var(--np-gutter);align-items:start;padding:8px 10px 9px 0}
/* a reply's icon as far in from its block's edge as from its top; its words on the text column */
.np-card .reply>.ic{justify-self:end;margin-top:2px}
.np-card .reply-say{color:var(--text)}
.np-card .reply-say a{color:var(--link);text-decoration:underline;text-underline-offset:2px}
.reply.mine{background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line)}
.reply.mine .ic{color:var(--muted)}
.nanswer{display:flex;align-items:flex-end;gap:6px}
.nanswer .ta{flex:1 1 auto;min-width:0;min-height:var(--h-md);max-height:140px;padding:6px 10px}
.nanswer .btn{flex:none}
/* a narrow window: the panel is under the stage, and its cards go side by side */
@media (max-width:900px){.npanel .nlist{display:grid;grid-template-columns:repeat(auto-fill,minmax(264px,1fr));align-items:start}}
</style>`;
