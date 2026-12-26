// The bench (./bench.page.mjs, ./bench-panel.page.mjs): its styles, one string Home's page carries after the Workshop's,
// from the UI kit's tokens. The Play window's grid (a top bar, a strip row, the stage and a panel of 340 px), its rules
// copied here under `bn-` classes; the panel, its tabs, its foot and the note cards are the shared notes panel's
// (./notes-panel.mts) and the composer the note kit's (Home carries both styles, and `.sbadge`). The top bar and the stage
// are night in both themes, as Play's are.
import { NIGHT } from './note-kit.mts';
import { CHECKER } from './ui-kit.mts';
export { benchLogic, benchView } from './bench.page.mjs';
export type { BenchApi, BenchChip, BenchGot, BenchLogic, BenchLogicFn, BenchMark, BenchNote, BenchNoteShell, BenchParts, BenchRequest, BenchTarget, BenchViewFn } from './bench.page.mjs';
export { benchPanel } from './bench-panel.page.mjs';
export type { BenchPanelApi, BenchPanelCtx, BenchPanelData, BenchPanelFn, BenchTab } from './bench-panel.page.mjs';
export { benchCreate } from './bench-create.page.mjs';
export type { CreateApi, CreateParts, CreateSeed, CreateViewFn } from './bench-create.page.mjs';
export { createLogic } from './bench-create-logic.page.mjs';
export type { CreateBrought, CreateChip, CreateChoice, CreateChoiceId, CreateLeftOut, CreateOut, CreatePlan, CreatePlanDraft, CreateDraft, CreateFit, CreateFrame, CreateFrom, CreateLike, CreateLogic, CreateLogicFn, CreateMake, CreateStage } from './bench-create-logic.page.mjs';

/** The bench's styles, in their own `<style>` tag. */
export const BENCH_CSS = `<style>
/* while the bench shows, the Workshop's own bar, page and dock step aside */
.ws.is-bench>.ws-bar,.ws.is-bench>.ws-off,.ws.is-bench>.ws-page,.ws.is-bench>.ws-dockbox{display:none}
.ws.is-bench>.toasts{position:fixed;z-index:70}
.ws:not(.is-bench)>.bn-box{display:none}
/* the grid: the top bar, the strip row over the stage, the panel beside them */
/* the rhythm: the left edge the bar's mark, the strip's first chip and the facts line start on (--bn-x), the right edge
   of the bar, the strip and the panel (--bn-r), the strip's chips, the panel's sections and rows, the stage's gap */
.bn{--bn-x:16px;--bn-r:14px;--bn-chip-h:30px;--bn-join:12px;--bn-tools-gap:12px;--bn-sec-y:14px;--bn-sec-x:var(--bn-r);--bn-row-gap:10px;--bn-ctl-h:32px;--bn-label-w:64px;--bn-stage-gap:20px;--bn-foot-y:12px;--bn-got-gap:24px}
.bn{position:fixed;inset:0;z-index:50;display:grid;grid-template-columns:minmax(0,1fr) var(--panel-w);grid-template-rows:var(--top-h) var(--tools-h) minmax(0,1fr);grid-template-areas:"top top" "tools panel" "stage panel";background:var(--chrome);color:var(--text);font-size:var(--fs-ui);line-height:1.45}
.bn-top{color-scheme:dark;${NIGHT}}
.bn-top.shell-top{padding:0 12px 0 var(--bn-x)}
.bn-top .shell-title{max-width:220px}
.bn-home,.bn-logo{display:inline-flex;flex:none;border-radius:var(--r-md)}
.bn-top .stamp{flex:none;border-color:var(--bar-line);background:var(--bar-fill);color:var(--bar-text)}
.bn-mid{display:flex;align-items:center;justify-content:center;gap:var(--sp-2);min-width:0}
.bn .pill.k-acc,.bn .pill.k-warn,.bn .pill.k-rej,.bn .pill.k-info,.bn .pill.k-tgt,.bn .pill.k-none{border:0;padding:0 10px}
.bn .pill.k-acc{box-shadow:inset 0 0 0 1px var(--acc-line)}
.bn .pill.k-warn{box-shadow:inset 0 0 0 1px var(--edt-line)}
.bn .pill.k-rej{box-shadow:inset 0 0 0 1px var(--rej-line)}
.bn .pill.k-info{background:linear-gradient(var(--info-soft),var(--info-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--info-line);color:var(--info)}
.bn .pill.k-none{box-shadow:inset 0 0 0 1px var(--line-strong)}
.bn-top .pill{height:26px;padding:0 11px}
.bn-runchip{gap:6px;color:var(--muted);cursor:pointer}
.bn-runchip{flex:0 1 auto;min-width:0}
.bn-runchip b{flex:0 1 auto;min-width:0;color:var(--text);font-weight:600;max-width:440px;line-height:1.5;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.bn-runchip>:not(b){flex:none}
.bn-mid>:not(.bn-runchip){flex:none}
/* the way back, the state and the run at the left, what can be done at the right (the product bar above holds the game's
   name): at least 12 px apart at every width, and the run chip's name yields first (an ellipsis) */
.bn>.bn-top.shell-top{grid-template-columns:minmax(0,1fr) auto;column-gap:12px;min-height:var(--top-h)}
.bn>.bn-top>.bn-mid{justify-self:stretch;justify-content:flex-start}
.bn-mid>.bn-back{margin-left:-8px;padding:0 8px;color:var(--bar-text);font-weight:600}
.bn-rtag{white-space:nowrap}
.bn-runchip:hover{box-shadow:inset 0 0 0 1px var(--line-field)}
/* beside the decision: checks that never ran (the warning tone) and why only the person may decide (the refusal's), each
   a button whose press shows its whole words in a tip under it */
.bn-top .top-actions :is(.bn-nc,.bn-why){display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:var(--fs-small);font-weight:600}
.bn-top .top-actions .bn-nc{color:var(--edt)}
.bn-top .top-actions .bn-why{color:var(--rej)}
:is(.bn-nc,.bn-why) span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:200px}
.bn-tip{position:fixed;z-index:60;width:max-content;max-width:min(320px,calc(100vw - 16px));margin:0;padding:8px 10px;border-radius:var(--r-md);background:var(--chrome);box-shadow:0 0 0 1px var(--line-strong),var(--shadow-md);color:var(--text);font-size:var(--fs-small);line-height:1.45}
.bn-tip p{margin:0}
.bn-off{flex:none}
.bn-picks-by{color:var(--muted);font-size:var(--fs-small);white-space:nowrap}
.bn-verdict{display:grid;justify-items:center;gap:1px;line-height:1.05}
.bn-top .bn-word{min-width:0;max-width:min(30vw,260px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bn-verdict small{display:block;line-height:1.35;max-width:min(30vw,260px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:550}
.bn-decision-word.is-warning{color:var(--edt);max-width:min(16vw,210px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-small)}
@media(max-width:760px){.bn-decision-word.is-warning{position:absolute;max-width:1px;clip-path:inset(50%)}}
.bn-top .top-actions .btn-quiet{color:var(--bar-text);font-weight:600}
.bn-top .btn:not(.btn-primary):not(.btn-ghost):not(.btn-quiet){background:var(--bar-fill);border-color:var(--bar-line);color:var(--bar-strong)}
/* it only breaks the phone's bar into its two rows (below) */
.bn-top .tsep{display:none}
/* the bar gives way a step at a time while the thing's name shows less than its floor (the bench's fitTop, data-fit):
   the why to its mark, the WORKSHOP badge, Studio and Assets into the menu, the state to its mark */
.bn-top[data-fit] .top-actions :is(.bn-nc,.bn-why) span{display:none}
.bn-top[data-fit]:not([data-fit="1"]) .stamp{display:none}
.bn:not(.bc)>.bn-top:is([data-fit="3"],[data-fit="4"]) .bn-back{display:none}
.bn:not(.bc)>.bn-top:is([data-fit="3"],[data-fit="4"]) .bn-nav{display:inline-flex}
.bn-top[data-fit="4"] .bn-mid>[data-fk="bench-state"]{padding:0 8px}
.bn-top[data-fit="4"] .bn-mid .bn-sw{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
/* the strip row: the stages joined by a line, More takes, then the stage's view controls */
.bn-tools{grid-area:tools;display:flex;align-items:center;gap:var(--bn-tools-gap);min-width:0;height:var(--tools-h);padding:0 var(--bn-r) 0 var(--bn-x);border-bottom:1px solid var(--line);background:var(--chrome)}
.bn-strip{display:flex;align-items:center;flex:none;min-width:0}
/* the review's chips scroll in their own box, never under the panel: a fade and an arrow at an edge that hides some */
.bn-sbox{position:relative;display:flex;align-items:center;flex:0 1 auto;min-width:0}
.bn-sbox>.bn-strip{flex:0 1 auto;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;padding:4px 3px;margin:0 -3px;overscroll-behavior-x:contain}
.bn-sbox>.bn-strip::-webkit-scrollbar{display:none}
/* an edge past which chips hide fades out across the chip it cuts (--fl, --fr: the bench's stripEdges) */
.bn-sbox>.bn-strip:is([data-fade="l"],[data-fade="r"],[data-fade="lr"]){-webkit-mask-image:linear-gradient(to right,transparent 0,transparent calc(var(--fl,0px) * .75),#000 var(--fl,0px),#000 calc(100% - var(--fr,0px)),transparent calc(100% - var(--fr,0px) * .75),transparent 100%);mask-image:linear-gradient(to right,transparent 0,transparent calc(var(--fl,0px) * .75),#000 var(--fl,0px),#000 calc(100% - var(--fr,0px)),transparent calc(100% - var(--fr,0px) * .75),transparent 100%)}
/* the arrows take room of their own at the strip's ends while it scrolls, so they never cover a chip; the one with
   nothing past it stays in its place, faded */
.bn-cue{flex:none;display:grid;place-items:center;width:26px;height:26px;margin:0 2px;padding:0;border:0;border-radius:50%;background:var(--surface-2);box-shadow:0 0 0 1px var(--line-strong),var(--shadow-sm);color:var(--text);cursor:pointer}
.bn-cue.is-l{margin-left:0}
.bn-cue.is-r{margin-right:0}
.bn-cue.is-end{opacity:.35;cursor:default;box-shadow:0 0 0 1px var(--line)}
.bn-cue[hidden]{display:none}
.bn-cue:hover{box-shadow:0 0 0 1px var(--line-field),var(--shadow-sm)}
.bn-viewbtn{flex:none;gap:5px}
.bn-viewbtn[hidden]{display:none}
.bn-viewbtn[aria-expanded="true"]{box-shadow:inset 0 0 0 1px var(--accent-line)}
.bn-viewpop{position:fixed;z-index:60;max-width:calc(100vw - 16px);padding:8px 10px;border-radius:var(--r-md);background:var(--chrome);box-shadow:0 0 0 1px var(--line-strong),var(--shadow-md)}
.bn-viewpop[hidden]{display:none}
.bn-viewpop>.bn-vtools{flex-wrap:wrap;justify-content:flex-end;row-gap:8px}
.bn-viewpop>.bn-vtools .av-top,.bn-viewpop>.bn-vtools .av-bar{flex-wrap:wrap;row-gap:8px}
/* the first things View takes: the switch of views, the game's scale, Tile */
.bn-spill{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.bn-spill[hidden]{display:none}
/* the grounds folded into one swatch: its menu holds them */
.bn-gndbtn{flex:none;padding:0;width:var(--h-sm)}
.bn-gndbtn[hidden]{display:none}
.bn-gndbtn .bn-gndface{width:18px;height:18px;border-radius:var(--r-sm);pointer-events:none;box-shadow:none;transform:none}
.bn-gndbtn .bn-gndface .ic{width:10px;height:10px}
.bn-gndbtn[aria-expanded="true"]{box-shadow:inset 0 0 0 1px var(--accent-line)}
.bn-gndpop{position:fixed;z-index:60;padding:8px;border-radius:var(--r-md);background:var(--chrome);box-shadow:0 0 0 1px var(--line-strong),var(--shadow-md)}
.bn-gndpop[hidden]{display:none}
.bn-gndpop .av-grounds{display:flex;align-items:center;gap:6px}
/* Set aside's ask: a small popover under its button */
.bn-ask{position:fixed;z-index:60;display:grid;gap:8px;width:300px;max-width:calc(100vw - 16px);margin:0;padding:10px;border-radius:var(--r-md);background:var(--chrome);box-shadow:0 0 0 1px var(--line-strong),var(--shadow-md);color:var(--text)}
.bn-ask-name{font-size:var(--fs-small);overflow-wrap:anywhere}
.bn-ask input{width:100%;min-width:0;height:var(--h-md);margin:0;padding:0 10px;border:1px solid var(--line-field);border-radius:var(--r-sm);background:var(--surface-1);color:var(--text);font:inherit}
.bn-ask input:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
.bn-ask-row{display:flex;justify-content:flex-end;gap:8px}
.bn-ask-err{margin:0;color:var(--rej);font-size:var(--fs-small)}
.bn-ask-err[hidden]{display:none}
.bn-join{flex:none;width:var(--bn-join);height:2px;border-radius:1px;background:var(--line-strong)}
.bn-join.is-on{background:var(--acc-line)}
.bn-chip{position:relative;display:inline-flex;align-items:center;gap:7px;flex:none;height:var(--bn-chip-h);padding:0 11px 0 7px;border-radius:var(--r-md);background:var(--surface-1);box-shadow:inset 0 0 0 1px var(--line);color:var(--muted);font-weight:600;font-size:var(--fs-ui);white-space:nowrap;cursor:pointer;transition:box-shadow var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.bn-chip:hover{color:var(--text);box-shadow:inset 0 0 0 1px var(--line-field)}
.bn-chip.m-done,.bn-chip.m-you,.bn-chip.m-fail,.bn-chip.m-now{color:var(--text)}
.bn-chip[aria-pressed="true"]{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.bn-chip.m-skip{opacity:.45}
.bn-chip.m-skip .bn-cname{text-decoration:line-through;text-decoration-thickness:1.5px}
.bn-chip .sbadge{margin-left:-2px}
.bn-mark{position:relative;flex:none;display:inline-grid;place-items:center;width:16px;height:16px;border-radius:50%}
.bn-mark.m-done{background:var(--acc);color:var(--acc-ink)}
.bn-mark.m-not,.bn-mark.m-skip{box-shadow:inset 0 0 0 1.5px var(--line-field)}
.bn-mark.m-info::before{content:"";width:4px;height:4px;border-radius:50%;background:var(--line-field)}
.bn-mark.m-fail{background:var(--rej-fill);color:#fff}
.bn-mark.m-you{background:var(--edt);color:var(--edt-ink)}
.bn-mark.m-now::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--live);box-shadow:var(--glow-cyan)}
.bn-mark.m-now::after{content:"";position:absolute;inset:0;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--info-line)}
.bn-mark .ic{stroke-width:2.6}
/* Let the active step and any problem stand out from the finished steps. */
.bn:not(.bc) .bn-chip.m-done:not(:hover,[aria-pressed="true"]){background:transparent;box-shadow:none;color:var(--muted)}
.bn-chip .bn-mark.m-done{background:var(--acc-soft);color:var(--acc)}
.bn-chip[aria-pressed="true"] .bn-mark.m-you{background:var(--accent);color:var(--accent-ink)}
.bn-more:empty{display:none}
.bn-morebtn{border-style:dashed;border-color:var(--info-line);color:var(--info);background:transparent}
.bn-vtools{display:flex;align-items:center;gap:10px;flex:none;min-width:0}
.bn-vtools[hidden]{display:none}
.bn-vtools .av-top,.bn-vtools .av-bar{display:flex;align-items:center;flex-wrap:nowrap;gap:8px;min-height:0}
.bn-vtools .av-top:not(:has(>:not([hidden]):not(:empty))){display:none}
.bn-vtools .av-grounds{gap:5px}
.bn-vtools .av-sw{width:26px;height:26px}
.bn:not(.bc) .av-zoom :is([data-fk="art-fit"],[data-fk="art-one"]){padding:0 8px}
.bn-viewpop .av-zoom{flex-wrap:wrap;gap:6px;min-width:0}
.bn:not(.bc) :is(.av-gcaret,.av-ucaret,.bn-mtoggle){min-width:28px}
.bn:not(.bc) .bn-mtoggle{min-height:28px}
/* room around the touch-high controls */
@media (pointer:coarse){.bn{--tools-h:48px}}
.bn-vtools .av-k{min-width:38px}
/* one height across the strip row: the chips', every control's at its end (the views' switch included) */
.bn-tools .bn-gndbtn,.bn-vtools .btn,.bn-viewbtn{height:var(--bn-chip-h);min-width:var(--bn-chip-h)}
.bn-tools .bn-gndbtn,.bn-vtools .btn-icon{width:var(--bn-chip-h)}
/* the stage: night, what the chosen stage made large in it, the takes along its lower edge, one facts line */
.bn-stage{grid-area:stage;position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;color-scheme:dark;${NIGHT};background:var(--stage);color:var(--text)}
.bn-view{position:relative;flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center}
/* Keep the drawing's silhouette legible against the checker, including a near-black outline. */
.bn-view,.bn-gndbtn,.bn-gndpop,.bn-vtools{--check-a:color-mix(in srgb,var(--surface-2) 75%,var(--faint));--check-b:color-mix(in srgb,var(--surface-2) 69%,var(--faint))}
/* the art viewer's room ends over the facts line (and the caption over it), so a picture never runs under them */
.bn-view>.av{position:absolute;inset:0 0 40px;display:block}
.bn-stage:has(.bn-cap:not([hidden])) .bn-view>.av{bottom:62px}
.bn-view .av-stage{position:absolute;inset:0;height:auto;border:0;border-radius:0}
.bn-view .av-tile{left:auto;right:12px;bottom:12px}
.bn-facts{position:absolute;left:var(--bn-x);bottom:12px;z-index:3;display:flex;align-items:center;gap:6px;margin:0;color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none}
.bn-facts b{color:var(--text);font-weight:600}
.bn-stage:has(.bn-film:not([hidden])) .bn-facts{bottom:112px}
.bn-facts .is-warn{color:var(--edt);font-weight:600}
/* the words a take's step gave its picture: one quiet line over the facts */
.bn-cap{position:absolute;left:var(--bn-x);bottom:34px;z-index:3;max-width:calc(100% - 2 * var(--bn-x));margin:0;overflow:hidden;color:var(--muted);font-size:var(--fs-small);white-space:nowrap;text-overflow:ellipsis;pointer-events:none}
.bn-cap[hidden]{display:none}
.bn-stage:has(.bn-film:not([hidden])) .bn-cap{bottom:134px}
/* a painting's tick or miss for the clean, on its thumb's corner */
.bn-art{position:absolute;right:4px;bottom:4px;z-index:2;display:grid;place-items:center;width:16px;height:16px;border-radius:50%}
.bn-art.is-ok{background:var(--acc);color:var(--acc-ink)}
.bn-art.is-miss{background:var(--edt);color:var(--edt-ink)}
.bn-art .ic{stroke-width:2.6}
.bn-pickb>.bn-art{right:6px;bottom:6px;width:20px;height:20px}
/* views of one thing: named thumbs, no number and no pick ring */
.bn-vi{flex:none;display:flex;flex-direction:column;align-items:center;gap:4px;padding:0;border:0;background:none;color:var(--muted);font-size:var(--fs-small);font-weight:600;cursor:pointer}
.bn-vi[data-said] .bn-vf>:first-child{opacity:.45}
.bn-vn{max-width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bn-vf{position:relative;display:grid;place-items:center;width:88px;height:64px;border-radius:var(--r-md);overflow:hidden;opacity:.8;${CHECKER(12)};box-shadow:0 0 0 1px var(--pane-line);transition:opacity var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.bn-vf .ws-pic{background:transparent}
.bn-vi:hover .bn-vf{opacity:1}
.bn-vi.is-on{color:var(--text)}
.bn-vi.is-on .bn-vf{opacity:1;box-shadow:0 0 0 2px var(--accent-line)}
.bn-film{flex:none;display:flex;align-items:center;justify-content:safe center;gap:12px;height:100px;padding:0 16px;border-top:1px solid var(--line);background:var(--chrome);overflow-x:auto}
.bn-film[hidden]{display:none}
.bn-fi{position:relative;flex:none;display:grid;place-items:center;width:72px;height:72px;padding:0;border-radius:var(--r-md);overflow:hidden;opacity:.8;${CHECKER(12)};box-shadow:0 0 0 1px var(--pane-line);cursor:pointer;transition:opacity var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.bn-fi:hover,.bn-fi.is-picked{opacity:1}
.bn-fi.is-picked{box-shadow:0 0 0 2px var(--acc)}
.bn-fi.is-on{opacity:1;box-shadow:0 0 0 2px var(--accent-line)}
.bn-fi .ws-pic{background:transparent}
.bn-fi .fi-num{left:4px;bottom:4px}
.bn-pk{position:absolute;right:4px;top:4px;display:grid;place-items:center;width:16px;height:16px;border-radius:50%;background:var(--acc);color:var(--acc-ink)}
.bn-pk.is-aside{background:var(--edt);color:var(--edt-ink)}
.bn-empty{display:flex;flex-direction:column;align-items:center;gap:10px;color:var(--muted);font-weight:600}
.bn-file{display:grid;place-items:center;gap:14px}
/* The source is a fixed reference. All art tools still operate on the actual clean output. */
.bn-original{position:absolute;inset:0 55% 40px 0;display:grid;place-items:center;overflow:hidden;border-right:1px solid var(--line-field);${CHECKER(18)}}
.bn-original[hidden]{display:none}
.bn-original img{position:absolute;inset:18% 24%;width:52%;height:64%;object-fit:contain;image-rendering:pixelated}
.bn-processed{position:absolute;top:0;left:0;right:0;z-index:2;pointer-events:none}
.bn-view:has(.bn-original:not([hidden]))>:is(.bn-processed,.av){left:45%}
.bn-imagehead{position:absolute;top:16px;left:16px;display:flex;align-items:center;gap:10px;padding:7px 10px;border:1px solid var(--line-strong);border-radius:var(--r-md);color:var(--text);background:var(--chrome);font-size:var(--fs-ui)}
.bn-imagehead span{color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums}
.bn-toggle-source{position:absolute;top:16px;right:16px;pointer-events:auto}
@media(max-width:650px){
.bn-imagehead{top:6px;left:6px;gap:4px;padding:5px;font-size:var(--fs-small)}
.bn-toggle-source{top:auto;bottom:0;right:8px;font-size:var(--fs-small)}
.bn-processed{bottom:44px}
.bn-view:has(.bn-original) .av-tile{left:4px;right:auto;bottom:6px}
}
.bn-3d{position:absolute;inset:0;display:flex;flex-direction:column}
.bn-3d>:first-child{flex:1 1 auto;min-height:0}
.bn-3d .rv-ctl{position:absolute;left:50%;bottom:12px;transform:translateX(-50%)}
/* a sound: its waveform and its controls as one card (two of them side by side in Compare) */
.bn-sound{display:flex;flex-direction:column;width:min(100% - 32px,760px);height:min(100% - 24px,340px);border-radius:var(--r-lg);overflow:hidden;box-shadow:0 0 0 1px var(--pane-line)}
.bn-sound>.rv-audio{position:relative;inset:auto;flex:1 1 auto;min-height:0;padding:0}
.bn-sound .rv-wavebox{height:100%;border-radius:0;box-shadow:none}
/* the facts line keeps its own room under the sound */
.bn-view:has(>.bn-sound){padding-bottom:34px}
.bn-cmpc>.bn-sound{width:min(38vw,420px);height:200px}
.bn-camera:not(:empty){position:absolute;top:12px;left:50%;transform:translateX(-50%);display:flex;align-items:center;padding:5px;gap:5px;border-radius:var(--r-lg);background:var(--glass);border:1px solid var(--line);white-space:nowrap}
.bn-camera .btn,.bn-camera select{height:32px;padding:0 10px}
.bn-camera select{border:1px solid var(--line-strong);color:var(--text);background:var(--surface-1);border-radius:var(--r-md);cursor:pointer;font:600 var(--fs-small) var(--font-ui)}
.bn-camera [aria-pressed=true]{background:var(--accent-soft);color:var(--accent-text);border-color:var(--accent-line)}
@media(max-width:560px){.bn-camera:not(:empty){top:5px;padding:2px}.bn-camera .btn span{display:none}.bn-camera .btn{padding:0 7px}}
/* The timeline takes its own space so a fitted pose and the ×1 tile both stay clear of the controls. */
.bn-play{container-type:inline-size;flex:none;border-top:1px solid var(--line);background:var(--chrome);white-space:nowrap;font-variant-numeric:tabular-nums}
.bn-stage:has(.bn-play:not([hidden])) :is(.bn-facts,.bn-cap),.bn-play .rk-clip-n{display:none}
.bn-stage:has(.bn-play:not([hidden])) .bn-view>.av{bottom:0}
.bn-transport,.bn-poses{display:flex;align-items:center;gap:6px;padding:10px var(--bn-x);max-width:1040px;margin:auto}
.bn-transport .btn{height:32px;padding:0 10px;gap:6px;background:transparent}
.bn-transport .btn:hover,.bn-speed:hover{background:var(--surface-2)}
.bn-transport .btn[aria-pressed=true]:not([data-fk=clip-play]){background:var(--accent-soft);color:var(--accent-text);border-color:var(--accent-line)}
.bn-transport .rk-clip .btn{width:78px;border-color:var(--line-strong);background:var(--surface-2)}
.bn-transport [data-fk=bench-frame-note]{color:var(--accent-text)}
.bn-speed{height:32px;cursor:pointer;color:var(--text);background:var(--surface-1);border:1px solid var(--line-strong);border-radius:var(--r-md);padding:0 6px;font:600 var(--fs-small) var(--font-ui)}
.bn-index{margin-left:8px;font:600 var(--fs-ui) var(--font-code)}
.bn-ms{margin:0 6px;color:var(--muted);font-size:var(--fs-small);min-width:46px}
.bn-poses{position:relative;overflow-x:auto;scrollbar-width:thin;padding-top:2px;padding-bottom:14px;justify-content:safe center;gap:8px}
.bn-poses input{min-height:24px;flex:1;accent-color:var(--accent)}
.bn-pose{position:relative;flex:1 0 60px;max-width:120px;min-width:0;height:90px;display:grid;place-items:center;grid-template-rows:minmax(0,1fr) 16px;padding:3px 2px;background:var(--surface-1);border:1px solid var(--line);border-radius:var(--r-md);color:var(--muted);font:500 var(--fs-micro)/1 var(--font-code);cursor:pointer}
.bn-pose canvas{width:100%;height:100%;min-width:0;min-height:0;object-fit:contain;image-rendering:pixelated}
.bn-pose:hover{background:var(--surface-2);border-color:var(--line-strong);color:var(--text)}
.bn-pose.has-note::after{content:"";position:absolute;top:4px;right:4px;width:7px;height:7px;border-radius:50%;background:var(--edt);box-shadow:0 0 0 1px var(--chrome)}
.bn-pose-link{border:0;padding:0;background:none;color:var(--accent-text);font:inherit;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.bn-pose[aria-pressed=true]{border-color:var(--accent);color:var(--accent-text);box-shadow:inset 0 0 0 1px var(--accent);background:var(--accent-soft)}
@container (max-width:740px){
  .bn-transport,.bn-poses{padding:7px 8px;gap:4px}
  .bn-transport .btn{min-width:32px;padding:0 6px}
  .bn-transport .btn>span{display:none}
  .bn-poses{padding-top:1px}
  .bn-pose{height:68px;flex-basis:50px}
}
@container (max-width:475px){
  .bn-ms{display:none}
  .bn-index{margin:0 3px;font-size:var(--fs-small)}
  .bn-speed{padding:0 2px}
  .bn-transport .rk-clip .btn{width:34px;font-size:0;gap:0}
  .bn-pose{height:60px;flex-basis:39px;grid-template-rows:minmax(0,1fr) 14px}
}
@container (max-width:345px){.bn-transport{gap:2px;padding-inline:3px}.bn-index{margin:0}}
@media(max-width:900px){.bn:not(.bc):has(.bn-play:not([hidden]),.v3d-character){grid-template-rows:auto var(--tools-h) minmax(0,1fr) 34dvh}}
/* A second take adds a filmstrip. On a phone keep room for the posed model above the scrubber. */
@media(max-width:900px){
 .bn:not(.bc):has(.v3d-character){grid-template-rows:auto var(--tools-h) minmax(0,1fr) 24dvh}
 .bn-stage:has(.v3d-character) .bn-film{height:60px}
 .bn-stage:has(.v3d-character) .bn-fi{width:46px;height:46px}
 /* named thumbs: lower, their names always in sight */
 .bn-film:has(.bn-vi){height:76px}
 .bn-stage:has(.bn-film:not([hidden]) .bn-vi) .bn-facts{bottom:86px}
 .bn-vf{height:44px;grid-template:100%/100%}.bn-vf>:first-child{transform:scale(.68)}
 .bn-stage:has(.v3d-character) .bn-film:has(.bn-vi){height:60px}
 .bn-stage:has(.v3d-character) .bn-vf{width:56px;height:30px}.bn-stage:has(.v3d-character) .bn-vf>:first-child{transform:scale(.46)}
 /* the film names the part: a posed model takes the facts line's room */
 .bn-stage:has(.v3d-character):has(.bn-film:not([hidden]) .bn-vi) .bn-facts{display:none}
 .bn-stage:has(.bn-film:not([hidden]) .bn-vi) .bn-3d>.rv-ctl:has(.v3d-review){margin-bottom:8px}
}
/* a check's measures over the stage's top right corner (the ruler's foot and the facts stay clear), one column edge for each part */
.bn-meas{position:absolute;right:var(--bn-r);top:16px;z-index:4;display:grid;grid-template-columns:16px auto auto auto;column-gap:10px;row-gap:2px;max-width:calc(100% - 2 * var(--bn-r));margin:0;padding:8px 40px 8px 12px;list-style:none;border-radius:var(--r-md);background:var(--glass);box-shadow:var(--pop),inset 0 0 0 1px var(--line);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
/* a failed step's box: one home at every width, the stage's top right (where a check's measures sit), clear of the
   art's middle and of the facts line */
.bn-fail{position:absolute;right:var(--bn-r);top:16px;z-index:4;box-sizing:border-box;max-width:min(360px,calc(100% - 2 * var(--bn-r)));display:flex;flex-direction:column;gap:4px;padding:9px 12px;border-radius:var(--r-md);background:var(--glass);box-shadow:var(--pop),inset 0 0 0 1px var(--line);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
.bn-fail p{margin:0}
.bn-fhead{display:flex;align-items:center;gap:8px;color:var(--rej)}
.bn-fhead b{font-weight:700}
.bn-fnum{padding-left:22px;color:var(--text);font-variant-numeric:tabular-nums}
.bn-fwhy{padding-left:22px;color:var(--muted);font-size:var(--fs-small)}
.bn-fwhy summary{line-height:26px;width:max-content;cursor:pointer;color:var(--accent-text);font-weight:600}
.bn-fwhy summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
.bn-fwhy p{margin-top:4px;line-height:1.45}
.bn-meas li,.bn-checks li{display:grid;grid-template-columns:16px minmax(56px,auto) minmax(48px,auto) auto;align-items:center;gap:10px;min-height:26px;font-variant-numeric:tabular-nums;white-space:nowrap}
.bn-meas li.bn-miss,.bn-checks li.bn-miss{display:flex;align-items:flex-start;gap:8px;max-width:380px;padding:3px 0 5px;color:var(--rej);font-weight:600;white-space:normal}
.bn-miss .ic{flex:none;margin-top:2px}
.bn-meas>li{grid-column:1/-1;grid-template-columns:subgrid}
.bn-meas>li.bn-miss{grid-column:1/-1}
/* the measures' own toggle (the subject's box on the picture goes with them): its corner, or all of it when hidden */
.bn-meas>li.bn-mtop{position:absolute;grid-column:auto;top:5px;right:5px;display:block;min-height:0}
.bn-meas.is-off{display:block;padding:3px}
.bn-meas.is-off>li.bn-mtop{position:static}
/* its headline (what failed first, else how many passed): the card shut to it at first, so the art stays in view */
.bn-meas>li.bn-mhead{display:flex;grid-column:1/-1;min-height:26px}
.bn-mopen{display:inline-flex;align-items:center;gap:10px;min-width:0;height:26px;padding:0;border:0;background:transparent;color:var(--text);font:600 var(--fs-ui)/1 var(--font-ui);cursor:pointer}
.bn-mopen>.ic{color:var(--muted)}
.bn-mopen:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
/* opened, it stays in the stage and scrolls where its rows are more than the stage's height */
.bn-meas:not(.is-shut):not(.is-off){box-sizing:border-box;max-height:calc(100% - 32px);overflow:auto;overscroll-behavior:contain}
/* the check's sentences behind Why, under its rows */
.bn-meas li.bn-miss .bn-fwhy{padding-left:0;font-weight:400}
.bn-meas.is-shut{display:flex;align-items:center;gap:6px;padding:3px 3px 3px 12px}
.bn-meas.is-shut>li.bn-mtop{position:static}
@media (max-width:560px){.bn-meas:not(.is-shut):not(.is-off){left:var(--bn-r);grid-template-columns:16px auto minmax(0,1fr)}.bn-meas li{white-space:normal}.bn-meas>li .bn-ml{grid-column:2/-1;padding-bottom:4px}.bn-meas li.bn-miss{max-width:none}}
.bn-mtoggle{width:26px;height:26px}
.bn-mk{color:var(--muted);font-weight:600}
.bn-mv{color:var(--text);font:600 var(--fs-ui)/1 var(--font-code)}
.bn-ml{color:var(--faint,var(--muted));font:400 var(--fs-small)/1 var(--font-code)}
.bn-meas .is-no .bn-mv,.bn-checks .is-no .bn-mv{color:var(--rej)}
/* create's Takes: 1 to the recipe's number, one chosen */
.bc-tchips{flex-wrap:wrap;display:inline-flex;gap:4px}
.bc-tchip{min-width:30px;height:28px;padding:0 8px;border-radius:var(--r-sm);background:var(--well);box-shadow:inset 0 0 0 1px var(--line);color:var(--muted);font:600 var(--fs-ui)/1 var(--font-code);cursor:pointer;transition:box-shadow var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.bc-tchip:hover{color:var(--text);box-shadow:inset 0 0 0 1px var(--line-field)}
.bc-tchip.is-on{background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent-line);color:var(--text)}
/* a pick: the takes large in a row, each with its number and at ×1 and ×2 */
.bn-pickset{scroll-padding:16px 0 74px;width:100%;max-height:100%;padding:30px 12px 60px;text-align:center;overflow:auto}
.bn-pickset h2{margin:0 0 16px;font-size:clamp(18px,2vw,26px);line-height:1.25;letter-spacing:-.02em}
.bn-pickset p{margin:4px 0 12px;color:var(--muted)}
.bn-pickset .bn-alert{color:var(--edt)}
.bn-pickb:disabled{cursor:default;opacity:.56}
.bn-picks{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:center;gap:26px}
.bn-pickc{display:flex;flex-direction:column;align-items:center;gap:12px}
.bn-pickb{position:relative;display:grid;place-items:center;padding:0;overflow:hidden;border-radius:var(--r-lg);${CHECKER(24)};box-shadow:0 0 0 1px var(--pane-line);cursor:pointer;transition:box-shadow var(--t-fast) var(--ease)}
.bn-pickb:hover{box-shadow:0 0 0 2px var(--line-field)}
.bn-pickb .ws-pic{background:transparent}
.bn-picklabel{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:var(--r-pill);font-weight:600;color:var(--muted)}
.bn-pickc.is-on .bn-picklabel{background:var(--accent);color:var(--accent-ink)}
.bn-pickc.is-on .bn-pickb{box-shadow:0 0 0 2px var(--chrome),0 0 0 4px var(--accent-line),0 10px 44px var(--accent-soft)}
.bn-view:has(.bn-pickset,.bn-cmp){background:radial-gradient(ellipse at 50% 45%,var(--surface-2),transparent 72%)}
.bn-stage:has(.bn-pickset) .bn-facts{bottom:0;left:0;width:100%;padding:12px var(--bn-x);background:var(--stage);overflow:hidden}
.bn-pick1x{display:flex;align-items:flex-end;gap:12px;min-height:34px}
.bn-pick1x>span{display:flex;flex-direction:column;align-items:center;gap:3px;color:var(--muted);font:600 var(--fs-micro)/1 var(--font-code)}
@media(max-width:450px){
  .bn-pickset{padding:12px 8px 46px}
  .bn-pickset p{margin-bottom:16px}
  .bn-picks{gap:12px}
  .bn-pickc{gap:7px}
  .bn-picklabel{padding:3px 8px}
  .bn-pick1x{gap:6px}
}
/* compare: two runs side by side */
.bn-cmp{display:flex;align-items:flex-start;justify-content:center;gap:96px;max-height:100%;width:100%;padding:60px 0 48px;overflow:auto}
.bn-endcmp{position:absolute;top:12px;right:12px;z-index:3}
.bn-cmpc{display:flex;flex-direction:column;align-items:center;gap:12px;margin:0}
.bn-cmpc>.ws-pic,.bn-cmpc>.av-mk>.ws-pic{${CHECKER(16)};box-shadow:0 0 0 1px var(--pane-line)}
.bn-cmpc>.av-mk[data-ruler="bottom"]{margin-bottom:34px}
.bn-cmph{display:flex;align-items:center;gap:8px;font-weight:600}
.bn-cmpm{color:var(--muted);font-size:var(--fs-small)}
.bn-ab{display:inline-grid;place-items:center;flex:none;width:20px;height:20px;border-radius:var(--r-sm);background:var(--accent);color:var(--accent-ink);font:700 var(--fs-micro)/1 var(--font-code)}
.bn-ab.is-b{background:var(--info);color:var(--bg)}
.bn-ab.is-off{box-sizing:border-box;background:transparent;border:1.5px dashed var(--line-field);color:var(--muted);opacity:.7;font-weight:600}
.bn-rrow:hover .bn-ab.is-off{border-color:var(--accent-line);color:var(--text);opacity:1}
/* the panel: the shared notes panel (NOTES_PANEL_CSS, ./notes-panel.mts: its tabs, pane, foot and cards), in the grid;
   the details' sections on its edge (--bn-sec-x, set there from the notes' own edge) */
.bn-panel{grid-area:panel;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:hidden;border-left:0;box-shadow:inset 1px 0 0 var(--line);background:var(--chrome)}
/* Review keeps the brief, evidence and consequences of approving together above the notes. */
.bn-review{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;overflow-wrap:anywhere;padding:18px var(--bn-sec-x);border-bottom:1px solid var(--line)}
.bn-review-head{margin:0;text-transform:uppercase;font:600 var(--fs-micro)/1.3 var(--font-ui);letter-spacing:.09em;color:var(--accent-text)}
.bn-brief,.bn-output,.bn-destination,.bn-note-empty{margin:0}
.bn-brief{font-size:17px;line-height:1.35;font-weight:600;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.bn-output,.bn-destination,.bn-note-empty{font-size:var(--fs-ui);line-height:1.5;color:var(--muted)}
.bn-output{margin-top:-6px;font-variant-numeric:tabular-nums}
.bn-preview,.bn-inspect{display:flex;align-items:center;gap:9px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);padding:10px 12px;color:var(--text);text-align:left;font:600 var(--fs-ui)/1.4 var(--font-ui);cursor:pointer;transition:border-color var(--t-fast)}
.bn-preview{flex-wrap:wrap;overflow:hidden;padding:0 0 10px}
.bn-preview img{width:100%;height:clamp(90px,16vh,150px);object-fit:contain;image-rendering:pixelated;background:var(--stage)}
.bn-preview span{margin-left:12px}
.bn-preview .ic{margin-right:12px}
.bn-preview span,.bn-inspect span{flex:1;min-width:0}
.bn-inspect.is-pass{color:var(--acc);background:var(--acc-soft);border-color:var(--acc-line)}
.bn-inspect.is-fail{color:var(--rej);background:var(--rej-soft);border-color:var(--rej-line)}
.bn-inspect.is-skip{color:var(--edt);background:var(--edt-soft);border-color:var(--edt-line)}
.bn-inspect:hover,.bn-preview:hover{border-color:var(--accent-line)}
.bn-review-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.bn-review-actions .btn{min-height:34px;flex:auto}
.bn-vary{width:100%;color:var(--accent-text);background:var(--accent-soft)}
.bn-record{min-width:0;padding:12px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1)}
.bn-rec-title,.bn-history button,.bn-history summary,.bn-repeat summary{display:flex;gap:7px;align-items:center;font-weight:600;color:var(--text)}
.bn-rec-title{margin-bottom:12px;font-size:15px}
.bn-rec-title:only-child{margin-bottom:0}
.bn-rec-title span,.bn-history span{margin-left:auto;color:var(--muted);font-size:var(--fs-small);font-weight:500}
.bn-record-row{position:relative;display:grid;gap:3px;margin:0 0 0 3px;padding:0 0 13px 14px;border-left:1px solid var(--line-strong);font-size:var(--fs-ui);line-height:1.45}
.bn-record-row:last-of-type{padding-bottom:0;border-color:transparent}
.bn-record-row::before{content:"";position:absolute;top:4px;left:-4px;width:7px;height:7px;border-radius:50%;background:var(--accent-text);box-shadow:0 0 0 3px var(--surface-1)}
.bn-record-row h4{margin:0;font-size:var(--fs-micro);color:var(--muted);text-transform:uppercase;letter-spacing:.09em}
.bn-record-row small{color:var(--muted);font-size:var(--fs-small)}
.bn-check-value{flex-wrap:wrap;overflow-wrap:anywhere;display:flex;align-items:center;gap:6px;line-height:1.7;color:var(--muted)}
.bn-check-value b{margin-left:auto;color:var(--text);font-variant-numeric:tabular-nums}
.bn-check-value .ic{color:var(--acc)}
.bn-check-value.is-no,.bn-check-value.is-no :is(.ic,b){color:var(--rej)}
.bn-source-link{display:inline-flex;align-items:center;gap:4px;color:var(--accent-text);font:inherit;cursor:pointer;text-align:left;padding:0;border:0;background:transparent}
.bn-source-link:hover{text-decoration:underline}
.bn-history,.bn-repeat{font-size:var(--fs-ui)}
.bn-history summary,.bn-repeat summary{cursor:pointer;padding:8px 0;list-style:none}
.bn-history[open] summary>.ic:last-child,.bn-repeat[open] summary>.ic:last-child{transform:rotate(180deg)}
.bn-history{border-block:1px solid var(--line)}
.bn-history button{background:none;border:0;padding:8px;width:100%;text-align:left;cursor:pointer;font:inherit;border-radius:var(--r-md)}
.bn-history button:hover{background:var(--hover)}
.bn-repeat{margin-top:12px;padding-top:3px;border-top:1px solid var(--line)}
.bn-repeat summary{color:var(--accent-text)}
.bn-repeat summary>.ic:last-child{margin-left:auto}
.bn-step-tools{min-width:0}
.bn-step-tools .ws-opt{grid-template-columns:minmax(0,1fr) minmax(105px,55%);padding-inline:6px}
.bn-step-tools .ws-dasks{margin-top:10px}
.bn-step-tools .ws-rail{background:var(--chrome)}
.bn-step-tools .ws-reqs{display:none}
.bn-subject{margin:-6px 0 0;color:var(--muted);font-size:var(--fs-ui);line-height:1.45;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.bn-motion{border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);padding:14px 12px 0;min-width:0}
.bn-motion dl{margin:0;display:grid;grid-template-columns:1fr 1.2fr 1fr;font-variant-numeric:tabular-nums}
.bn-motion dl>div+div{border-left:1px solid var(--line);padding-left:14px}
.bn-motion dt{color:var(--muted);font-size:var(--fs-small)}
.bn-motion dd{margin:3px 0 0;font-weight:600;font-size:var(--fs-ui)}
.bn-layout,.bn-layout span{display:flex;align-items:center;gap:5px}
.bn-layout{margin:14px 0 12px;color:var(--muted);justify-content:space-between;flex-wrap:wrap;font-size:var(--fs-small)}
.bn-motion .bn-repeat{margin:0}
.bn-motion .bn-repeat[open]{padding-bottom:12px}
.bn-motion .ws-eyebrow{display:none}
.bn-action-slot:not(:has(.bn-acts-list)){display:none}
.bn-action-slot>summary{padding-block:6px;cursor:pointer;color:var(--muted);font-size:var(--fs-small)}
.bn-front-status{position:absolute;z-index:3;inset:12px auto auto 12px;display:flex;align-items:center;gap:6px;pointer-events:none;padding:6px 10px;background:var(--glass);border-radius:var(--r-md);color:var(--edt);font-weight:600}
@media(max-width:1250px){.bn-front-status{top:68px;font-size:var(--fs-small)}}
@media(min-width:901px){.bn:has(.bn-play:not([hidden]) [data-fk="bench-frame-note"]) [data-fk="bench-note"]{display:none}}
.bn-actions{min-width:0;padding:10px;border-radius:var(--r-lg);border:1px solid var(--line);background:var(--surface-1)}
.bn-acts-head,.bn-acts-list button{display:flex;align-items:center;gap:8px;width:100%;padding:5px 8px;justify-content:space-between;color:var(--muted);font-size:var(--fs-small)}
.bn-acts-head{padding-bottom:9px}
.bn-acts-head b{color:var(--text);font-size:var(--fs-ui)}
.bn-acts-list{display:grid;gap:3px;max-height:200px;overflow:auto;scrollbar-width:thin}
.bn-acts-list button{background:none;border:1px solid transparent;border-radius:var(--r-md);cursor:pointer;min-height:36px;font-variant-numeric:tabular-nums}
.bn-acts-list button b{flex:1;text-align:left;color:var(--text);font:600 var(--fs-ui) var(--font-ui);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bn-acts-list button:hover{background:var(--surface-2)}
.bn-acts-list button[aria-pressed=true]{border-color:var(--accent-line);background:var(--accent-soft);color:var(--accent-text)}
.bn-review .bn-preview:not(:has(img)){padding:10px 12px;flex-wrap:nowrap}
.bn-review .bn-preview:not(:has(img)) :is(span,.ic){margin:0}
.bn-ms.is-trial{color:var(--edt)}
.bn-fail-frames{display:flex;flex-wrap:wrap;gap:4px}
.bn-fail-frames button{color:var(--rej)}
/* The agent can offer a choice on an open brief. Both the live composer and its request use this control. */
.ws-question{display:grid;gap:8px;min-width:0;margin:12px 0;padding:0;border:0}
.ws-qtitle{margin:0 0 16px;padding:0;font:600 var(--fs-title)/1.4 var(--font-ui);color:var(--text);overflow-wrap:anywhere;max-width:100%}
.ws-qcontext{margin:18px 0 0;border-top:1px solid var(--line);padding-top:12px;color:var(--muted)}
.ws-qcontext summary{display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:600}
.ws-qcontext[open] summary{margin-bottom:12px}
.ws-qcontext[open] summary .ic{transform:rotate(180deg)}
.ws-qcontext .btn{margin-top:12px}
.bc-choose:has(.ws-question) .bc-request{margin-top:24px}
.bc-choose .ws-question{margin:0;border-bottom:1px solid var(--line);padding-bottom:20px}
.bc-request:has(.ws-question) .bc-said{font-size:var(--fs-ui);color:var(--muted);margin:0}
.ws-dock:has(.ws-question) .ws-dock-head h2{display:flex;gap:8px;align-items:center}
.ws-option:focus-within{outline:2px solid var(--accent-line);outline-offset:2px}
.ws-option{display:flex;gap:12px;align-items:center;min-height:44px;padding:10px 14px;border-radius:var(--r-lg);border:1px solid var(--line-strong);background:var(--surface-1);color:var(--text);text-align:left;cursor:pointer;overflow-wrap:anywhere}
.ws-option:has(input:checked),.ws-option:hover{border-color:var(--accent-line);background:var(--accent-soft)}
.ws-option input[type=radio]{margin:0;flex:none;width:16px;height:16px;accent-color:var(--accent)}
.ws-question>.btn{min-height:38px;margin-top:4px}
.ws-answered{display:flex;align-items:center;gap:6px;color:var(--acc);font-weight:600}
@media(min-width:761px){
  .ws-dock.k-request:has(.ws-question,.ws-answered){--run-h:min(80dvh,660px);width:min(560px,calc(100% - 48px));height:auto;bottom:24px;margin:auto;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1);overflow:hidden;box-shadow:var(--shadow-lg),0 0 0 100vmax var(--overlay)}
  .ws-dock.k-request:has(.ws-question,.ws-answered) .ws-dreq{max-width:none}
}
.ws-qerr{color:var(--rej)}
.bn-intro .bn-note-head{flex-wrap:wrap;margin:16px var(--bn-sec-x) 0}
.bn-note-head .btn{margin-left:auto}
.bn .ncard .reply:focus{outline:2px solid var(--focus);outline-offset:2px}
.bn-snap .shead .name-input:not(:focus):placeholder-shown{max-width:clamp(110px,17vw,220px)}
.bn-note-empty{padding:var(--bn-sec-x)}
.bn-review.is-stage .bn-preview{flex-wrap:nowrap;padding:4px 0}
.bn-review.is-stage .bn-preview span{margin:0}
.bn-review.is-stage .bn-preview img{width:68px;height:40px;margin-left:5px;border-radius:var(--r-md)}
@media (max-width:900px),(max-height:730px){
.bn-review{gap:10px;padding:12px var(--bn-sec-x)}
.bn-preview{flex-wrap:nowrap;padding:4px 0}
.bn-preview span{margin:0}
.bn-preview img{width:68px;height:40px;margin-left:5px;border-radius:var(--r-md)}
.bn-brief{font-size:15px;-webkit-line-clamp:2}
.bn-pickset{padding-top:12px}
.bn-pickset p{margin:4px 0 14px;font-size:var(--fs-small)}
}
@media(max-width:600px){
.bn-toggle-source,.bn-review-actions .btn,.bn-repeat summary,.bn-history summary,.bn-history button{min-height:40px}
.bc-linked .btn{width:36px;height:36px}
.bn-brief{line-height:1.25}
.bn-record{padding:12px}
}
/* the run on show's own head in Notes where it has none and other runs' notes follow */
.bn-nnone{margin:0;color:var(--muted);font-size:var(--fs-small)}
.bn-nempty{display:flex;flex-direction:column;align-items:center;gap:12px;padding:56px 22px;color:var(--muted)}
.bn-nempty .card-ico{width:44px;height:44px;border-radius:var(--r-lg)}
/* details: sections of label rows, the options folded */
.bn-psec{padding:var(--bn-sec-y) var(--bn-sec-x);border-bottom:1px solid var(--line-soft)}
.bn-psec:last-child{border-bottom:0}
.bn-eyebrow{display:flex;align-items:center;gap:6px;margin:0 0 10px;color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}
.bn-kv{display:grid;grid-template-columns:62px minmax(0,1fr);align-items:center;gap:10px;min-height:30px}
.bn-k{color:var(--muted);font-size:var(--fs-small);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bn-v{display:flex;align-items:center;gap:6px;min-width:0;color:var(--text);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.bn-v.is-wrap{display:block;white-space:normal;overflow-wrap:anywhere;line-height:1.45;padding:5px 0}
.bn-checks{display:grid;grid-template-columns:16px minmax(56px,auto) minmax(48px,auto) minmax(0,1fr);column-gap:10px;row-gap:2px;margin:0;padding:0;list-style:none}
.bn-checks>li{grid-column:1/-1;grid-template-columns:subgrid}
.bn-checks .bn-mk{color:var(--text)}
/* a long limit ("must be more than a quarter of 32x32") wraps in its column, never cut at the panel's edge */
.bn-checks .bn-ml{white-space:normal;line-height:1.3;padding:3px 0}
.bn-checks .bn-unchecked .bn-mv{color:var(--edt);font-family:var(--font-ui)}
.bn-more-opts>summary{margin:0;cursor:pointer;list-style:none;justify-content:space-between;color:var(--accent-text)}
.bn-more-opts>summary::-webkit-details-marker{display:none}
.bn-more-opts[open]>summary .ic{transform:rotate(180deg)}
/* runs: Compare, then the thing's runs as rows */
.bn-runbar{display:flex;align-items:center;gap:8px;padding:10px var(--bn-sec-x);border-bottom:1px solid var(--line-soft)}
.bn-cmpbtn[aria-pressed="true"]{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);border-color:var(--accent-line);color:var(--text)}
.bn-rrows{display:flex;flex-direction:column;gap:2px;padding:6px var(--bn-sec-x)}
.bn-rrow{display:flex;align-items:center;gap:10px;width:100%;padding:7px 8px;border-radius:var(--r-md);text-align:left;cursor:pointer;transition:background var(--t-fast) var(--ease)}
.bn-rrow:hover{background:var(--hover)}
.bn-rrow.is-on{background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent-line)}
.bn-rthumb{flex:none;display:grid;place-items:center;width:44px;height:44px;border-radius:var(--r-md);overflow:hidden;${CHECKER(8)};box-shadow:inset 0 0 0 1px var(--pane-line)}
.bn-rthumb .ws-pic{background:transparent}
.bn-rthumb .ws-filetile{border:0}
.bn-rmain{flex:1 1 auto;display:flex;flex-direction:column;gap:3px;min-width:0}
.bn-rname{display:flex;align-items:center;gap:7px;font-weight:600}
.bn-rname b{font-weight:700}
.bn-rname .pill{height:20px;padding:0 8px}
.bn-rstate{color:var(--muted);font-size:var(--fs-small);font-weight:600}
.bn-rstate.t-info{color:var(--info)}.bn-rstate.t-acc{color:var(--acc)}.bn-rstate.t-rej{color:var(--rej)}
.bn-rsub{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.bn-rchip{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px;border-radius:var(--r-sm);background:var(--well);box-shadow:inset 0 0 0 1px var(--line);color:var(--muted);font-size:var(--fs-small);font-weight:600;white-space:nowrap}
.bn-rli{position:relative}
.bn-rli.has-rep .bn-rwhen{visibility:hidden}
.bn-rrep{position:absolute;right:8px;top:50%;transform:translateY(-50%);display:inline-flex;align-items:center;gap:4px;color:var(--muted);font-size:var(--fs-small);font-weight:600;text-decoration:none;white-space:nowrap}
.bn-rrep:hover{color:var(--text);text-decoration:underline}
.bn-rwhen{flex:none;color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums;white-space:nowrap}
/* The brief uses the whole stage. A new run from a specific asset keeps its setup panel. */
.bn .grow{flex:1 1 auto}
.bc-mid{gap:var(--sp-2);min-width:0}
.bc-mid>.bc-last{min-width:0;flex:0 1 auto}
.bc-last span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
@media(max-width:680px){.bc-last span,.bc-last .ic{display:none}}
.bc-restore{color:var(--accent-text);text-decoration:underline;margin-left:4px}
.bc-methods{display:contents}
.bc-make{gap:8px;min-height:42px;font-size:14px}
.bc-make[aria-disabled=true]{cursor:progress}
.bc-make .kbd{background:transparent;border-color:currentColor;color:inherit;opacity:.8}
.bc-cost{display:inline-flex;align-items:center;margin-left:2px;padding:0 6px;height:18px;border-radius:var(--r-pill);background:rgba(255,255,255,.16);font:600 var(--fs-micro)/18px var(--font-ui)}
.bc-cost.is-paid{padding:0 3px;background:transparent}
.bc-panel .bc-cost{background:var(--well);box-shadow:inset 0 0 0 1px var(--line);color:var(--muted)}
.bc-panel .bc-cost.is-paid{background:transparent;box-shadow:none}
/* The strip scrolls within its column even for long recipes. The menus open outside its scroll box. */
.bc-strip{flex:0 1 auto;overflow:auto;scrollbar-width:none;padding:4px 2px}
.bc-strip[hidden]{display:none}
.bc-strip::-webkit-scrollbar{display:none}
.bc-strip .bn-mark.m-not{width:8px;height:8px}
.bc-chip.is-start{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.bc-chip.no-choice{cursor:default}
.bc-chip.no-choice:not(.m-skip):not(.is-skip):not(.is-start){color:var(--faint,var(--muted))}
.bc-chip.bc-result{cursor:default;background:transparent;box-shadow:inset 0 0 0 1px var(--line)}
.bc-flag{display:inline-grid;place-items:center;flex:none;width:16px;height:16px;border-radius:50%;background:var(--accent);color:var(--accent-ink)}
.bc-flag .ic{stroke-width:2.4}
.bc-flag.f-skip{background:var(--surface-3,var(--well));color:var(--text);box-shadow:inset 0 0 0 1.5px var(--line-field)}
.bc-flag.f-stop{border-radius:4px;background:var(--edt);color:var(--edt-ink)}
.bc-flag.f-auto{background:var(--accent-soft);color:var(--accent-text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.bc-chip.is-rule{color:var(--muted)}
.bc-chip.is-skip{color:var(--muted)}
.bc-chip.is-skip .bn-cname{text-decoration:line-through;text-decoration-thickness:1.5px}
.bc-chip.is-skip::after{content:"";position:absolute;left:-1px;right:-1px;top:50%;height:2px;margin-top:-1px;background:var(--line-strong);opacity:.7;pointer-events:none}
.bc-chip.is-stop{color:var(--text);box-shadow:inset 0 0 0 1px var(--edt-line)}
.bc-chip.is-after{opacity:.45}
.bn-join.is-after{opacity:.45}
.bc-sbox{position:relative;display:inline-flex;flex:none}
.bc-menu{position:fixed;left:var(--mx,0);top:calc(var(--my,0px) + 6px);z-index:30;display:none;flex-direction:column;align-items:stretch;min-width:150px;padding:4px;border-radius:var(--r-md);background:var(--surface-1);box-shadow:0 0 0 1px var(--line-strong),var(--shadow-md)}
.bc-menu::before{content:"";position:absolute;left:0;right:0;top:-7px;height:7px}
.bc-sbox.is-open .bc-menu{display:flex}
.bc-caret{display:inline-grid;place-items:center;flex:none;width:20px;height:100%;margin:0 -8px 0 -3px;color:var(--muted)}
.bc-caret:hover{color:var(--text);background:var(--line)}
.bc-menu{width:max-content}
.bc-mi{display:flex;align-items:center;gap:8px;height:30px;padding:0 10px 0 8px;border:0;border-radius:var(--r-sm);background:transparent;color:var(--text);font:600 var(--fs-small)/1 var(--font-ui);text-align:left;white-space:nowrap;cursor:pointer}
.bc-mi:hover,.bc-mi:focus-visible{background:var(--surface-2)}
.bc-mi:focus-visible{outline:2px solid var(--accent-text);outline-offset:-2px}
.bc-mi.is-on{color:var(--accent-text)}
.bc-mi.is-off{align-items:flex-start;height:auto;min-height:30px;padding-top:8px;padding-bottom:8px;color:var(--faint,var(--muted));white-space:normal;cursor:default}
.bc-mi.is-off:hover{background:transparent}
.bc-mi.is-off>.ic{margin-top:1px}
.bc-mw{display:flex;flex-direction:column;gap:3px}
.bc-mwhy{max-width:220px;color:var(--muted);font:500 var(--fs-micro)/1.3 var(--font-ui)}
/* The brief and its sources come first. Keep the live size frame in the same view. */
.bc-stage{background:radial-gradient(ellipse at 50% 25%,var(--surface-2),transparent 75%),var(--stage)}
.bc-stage .bc-view{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;align-items:center;overflow:auto;padding:40px var(--bn-x) 56px}
.bc-first,.bc-zones,.bc-got{margin:auto 0}
.bc-first{display:flex;flex-direction:column;align-items:center;gap:var(--bn-stage-gap);width:min(680px,100%)}
.bc-heading{display:flex;align-items:center;gap:14px;width:min(680px,100%);text-align:left}
.bc-view>.bc-heading{margin:0 0 24px}
.bc-heading-text{min-width:0;flex:1}
.bc-heading h1{margin:0;font:600 25px/1.2 var(--font-ui);letter-spacing:-.02em;overflow-wrap:anywhere}
.bc-heading-text span{display:block;margin-top:4px;color:var(--muted);font-size:var(--fs-ui);overflow-wrap:anywhere}
.bc-emblem{display:grid;place-items:center;width:52px;height:52px;flex:none;overflow:hidden;border-radius:12px;background:var(--accent-soft);color:var(--accent-text)}
.bc-emblem canvas{max-width:36px;height:34px;image-rendering:pixelated}
.bc-emblem .ws-pic{transform:scale(.6);transform-origin:top left}
.bc-entry{position:relative;display:inline-flex;align-items:center;gap:8px;min-height:36px;max-width:52%;padding:0 12px;border:1px solid var(--line-strong);border-radius:var(--r-md);color:var(--text);background:var(--surface-1);font-weight:600;overflow-wrap:anywhere}
.bc-entry:hover,.bc-entry:focus-within{border-color:var(--accent-line);background:var(--accent-soft)}
.bc-entry select{position:absolute;inset:0;width:100%;height:100%;cursor:pointer;opacity:0}
.bc-composer{display:grid;gap:14px;width:100%;padding:20px;border:1px solid var(--line-strong);background:var(--surface-1);border-radius:14px;box-shadow:var(--shadow-md)}
.bc-composer:focus-within{border-color:var(--accent-line);box-shadow:0 0 0 3px var(--accent-soft),var(--shadow-md)}
.bc-frame{display:flex;flex-direction:column;align-items:center;gap:8px;margin:0}
.bc-px{--c:8px;background-color:var(--check-a);background-image:linear-gradient(90deg,var(--line) 1px,transparent 1px),linear-gradient(var(--line) 1px,transparent 1px);background-size:var(--c) var(--c);box-shadow:0 0 0 1px var(--accent-line),0 8px 32px var(--accent-soft);border-radius:2px}
.bc-frame.is-guess .bc-px,.bc-frame.is-guess .thing{opacity:.55}
.bc-frame.is-guess .bc-dim,.bc-frame.is-guess text.v{color:var(--faint,var(--muted));fill:var(--faint,var(--muted))}
.bc-dim{color:var(--muted);font:600 var(--fs-small)/1 var(--font-code);font-variant-numeric:tabular-nums}
.bc-framebox{display:flex;justify-content:center;align-items:center;gap:clamp(20px,4vw,52px);flex-wrap:wrap;width:100%;padding:12px 0 0 24px}
.bc-px canvas{display:block;width:100%;height:100%;image-rendering:pixelated}
.bc-px canvas[hidden],.bc-sample canvas[hidden]{display:none}
.bc-actual{display:grid;justify-items:center;gap:8px;color:var(--muted);font-size:var(--fs-small)}
.bc-actual b{font-weight:600}
.bc-sample{display:grid;place-items:center;min-width:84px;min-height:72px;border-radius:var(--r-md);box-shadow:0 0 0 1px var(--line);${CHECKER(12)}}
.bc-sample canvas{image-rendering:pixelated}
.bc-actual .btn{color:var(--accent-text)}
.bc-stage.is-over .bc-composer{border-color:var(--accent-line);background:var(--well)}
.bc-ground{width:min(620px,100%)}
.bc-svg{display:block;width:100%;height:auto;overflow:hidden;-webkit-mask-image:radial-gradient(ellipse 60% 90% at 50% 70%,#000 55%,transparent 100%);mask-image:radial-gradient(ellipse 60% 90% at 50% 70%,#000 55%,transparent 100%)}
.bc-svg .g{stroke:var(--line);stroke-width:1}
.bc-svg .b{stroke:var(--muted);stroke-width:1.5}
.bc-svg .bar{stroke:var(--accent-line);stroke-width:2.5;stroke-linecap:round}
.bc-svg .sh{fill:rgba(0,0,0,.35)}
.bc-svg .thing{fill:var(--accent-soft);stroke:var(--accent-line);stroke-width:1.5;stroke-dasharray:5 4}
.bc-svg text{fill:var(--muted);font:500 11px var(--font-code)}
.bc-svg text.v{fill:var(--text);font-weight:600;font-size:13px}
.bc-box{display:grid;place-items:center;width:180px;height:180px;border-radius:var(--r-lg);box-shadow:inset 0 0 0 1.5px var(--line-strong);color:var(--muted)}
.bc-main{display:flex;flex-direction:column;gap:var(--bn-row-gap);width:100%}
.bc-main .ws-sfield{gap:6px}
.bc-main .ws-slabel{color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}
.bc-main .ws-sfield textarea,.bc-main .ws-sfield input:not([type="radio"]):not([type="checkbox"]){height:auto;min-height:0;padding:12px 14px;border-color:var(--line-strong);border-radius:var(--r-md);background:var(--surface-1);font-size:var(--fs-read);line-height:1.4;resize:none}
.bc-main .ws-sfield:first-child textarea{font-size:18px;min-height:74px;max-height:168px;field-sizing:content;padding:6px 0;line-height:1.5;border:0;outline:none;box-shadow:none}
.bc-main .ws-sfield:first-child textarea::placeholder{color:var(--muted)}
.bc-main .ws-sfield textarea:focus,.bc-main .ws-sfield input:focus{border-color:var(--accent-line)}
.bc-refs{display:flex;align-items:center;justify-content:flex-start;flex-wrap:wrap;gap:8px;width:100%;border-top:1px solid var(--line);padding-top:14px}
.bc-hint{margin-left:auto;color:var(--muted);font-size:var(--fs-small)}
.bc-ref{position:relative;display:grid;place-items:center;width:64px;height:64px;margin:0;border-radius:var(--r-md);overflow:hidden;${CHECKER(8)};box-shadow:inset 0 0 0 1px var(--pane-line)}
.bc-ref .ws-pic{background:transparent}
.bc-x{position:absolute;right:3px;top:3px;display:grid;place-items:center;width:26px;height:26px;padding:0;border:0;border-radius:50%;background:var(--glass);color:var(--text);box-shadow:inset 0 0 0 1px var(--line);cursor:pointer;opacity:0;transition:opacity var(--t-fast) var(--ease)}
.bc-ref:hover .bc-x,.bc-x:focus-visible{opacity:1}
@media(hover:none){.bc-ref .bc-x{opacity:1}}
.bc-add{border-style:dashed;background:var(--surface-2);color:var(--text)}
.bc-add:hover,.bc-add.is-over{border-color:var(--accent-line);color:var(--text)}
.bc-zones{display:flex;flex-wrap:wrap;align-items:stretch;justify-content:center;gap:var(--bn-stage-gap)}
.bc-drop{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;width:min(420px,100%);min-height:280px;padding:24px;border:1.5px dashed var(--line-field);border-radius:var(--r-lg);background:rgba(255,255,255,.015);color:var(--muted);text-align:center;transition:border-color var(--t-fast) var(--ease),background var(--t-fast) var(--ease)}
.bc-zones.n2 .bc-drop,.bc-zones.n3 .bc-drop{width:300px}
.bc-drop.is-over,.bc-stage.is-over .bc-drop{border-color:var(--accent-line);background:var(--accent-soft)}
.bc-dropi{display:grid;place-items:center;width:56px;height:56px;border-radius:var(--r-lg);background:var(--surface-1);box-shadow:inset 0 0 0 1px var(--line);color:var(--accent-text,var(--text))}
.bc-dropt{color:var(--text);font-size:var(--fs-read)}
.bc-dropl{color:var(--muted);font-size:var(--fs-small);font-weight:600}
.bc-dropb{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px;margin-top:6px}
.bc-paste{display:inline-flex;align-items:center;gap:3px;margin-left:4px;color:var(--faint,var(--muted))}
.bc-got{display:grid;grid-template-columns:auto;column-gap:var(--bn-got-gap);row-gap:14px;align-items:center;justify-items:center}
.bc-got.has-to{grid-template-columns:auto auto auto}
.bc-got.has-to>.bc-gotpic,.bc-got.has-to>.bc-gotto{align-self:end}
.bc-got.has-to:has(.av-mk[data-ruler="bottom"]) .av-mk{margin-bottom:28px}
.bc-gotpic,.bc-gotto{display:flex}
.bc-gotfoot{grid-column:1;grid-row:2;align-self:start;display:flex;flex-direction:column;align-items:center;gap:10px}
.bc-gotdim{grid-column:3;grid-row:2;align-self:start;line-height:1.45}
.bc-gotname{margin:0;max-width:360px;color:var(--muted);font-size:var(--fs-small);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bc-gotname b{color:var(--text)}
.bc-gotpic>.ws-pic,.bc-gotpic>.av-mk>.ws-pic,.bc-model{${CHECKER(16)};border-radius:var(--r-md);box-shadow:0 0 0 1px var(--pane-line)}
.bc-gotto .av-mk[data-ruler="left"]{margin-left:48px}
.bc-got .av-mk[data-ruler="bottom"],.bc-frame .av-mk[data-ruler="bottom"]{margin-bottom:28px}
.bc-arrow{color:var(--muted)}
.bc-model{position:relative;width:360px;height:300px;overflow:hidden}
.bc-fit{display:inline-flex;align-items:center;gap:8px;min-height:32px;max-width:100%;overflow-wrap:anywhere;margin:0;padding:4px 14px 0 10px;border-radius:var(--r-pill);background:var(--surface-1);box-shadow:inset 0 0 0 1px var(--line);font:600 var(--fs-ui)/1 var(--font-code);font-variant-numeric:tabular-nums}
.bc-fit.is-ok{box-shadow:inset 0 0 0 1px var(--acc-line);color:var(--text)}
.bc-fit.is-miss{box-shadow:inset 0 0 0 1px var(--rej-line);color:var(--rej);font-family:var(--font-ui)}
.bc-fit.is-wait{color:var(--muted)}
.bc-fit.is-warn{box-shadow:inset 0 0 0 1px var(--edt-line);color:var(--edt)}
.bc-fit.is-warn .ic,.bc-fit.is-miss .ic{flex:none}
.bc-stage .bn-facts{position:static;flex:none;margin:0 var(--bn-x) 14px;overflow:hidden}
.bc-stage .bn-facts:empty{display:none}
.bc-first.is-sent{width:min(100%,420px)}
.bc-sentbox{display:flex;flex-direction:column;align-items:center;gap:var(--bn-stage-gap);margin:auto 0}
.bc-sentbox>.bc-zones{margin:0}
.bc-receipt{display:grid;justify-items:start;gap:14px;width:min(100%,420px);margin-inline:auto;padding:18px 0;border-top:1px solid var(--line)}
.bc-receipt .bc-costline{font-size:var(--fs-ui);line-height:1.55}
.bc-receipt .bc-costline+.bc-costline{font-size:var(--fs-small);margin-top:3px}
.bc-receipt .btn{min-height:36px}
.bc-with{display:inline-flex;align-items:center;gap:8px;margin:0;color:var(--muted);font-size:var(--fs-small);font-weight:600}
/* A brief and its asset references. */
.bc[data-choose] .bc-stage{background:radial-gradient(ellipse at 50% 31%,var(--accent-soft),transparent 65%),var(--stage)}
.bc-choose{width:min(744px,100%);margin:auto 0;display:flex;flex-direction:column;align-items:center}
.bc-hero{display:flex;gap:12px;align-items:center;margin-bottom:20px;color:var(--accent-text);background:radial-gradient(ellipse,var(--accent-soft),transparent 72%)}
.bc-hero canvas{height:75px;image-rendering:pixelated;filter:drop-shadow(0 8px 16px var(--accent-soft))}
.bc-hero .ic:first-child{margin-top:32px;color:var(--edt)}
.bc-hero .ic:last-child{margin-bottom:36px}
.bc-chead{margin:0;color:var(--text);font:700 clamp(23px,3vw,36px)/1.25 var(--font-brand);letter-spacing:-.035em;word-spacing:-.18em;text-align:center}
.bc-chead+.bc-composer{margin-top:28px}
.bc-sub{margin:12px 0 28px;color:var(--muted);font-size:var(--fs-read);text-align:center;text-wrap:balance}
.bc-help{margin:16px 0 0;color:var(--muted);font-size:var(--fs-ui);text-align:center;text-wrap:balance}
.bc-composer.bc-request{padding:22px;gap:16px;grid-template-columns:minmax(0,1fr);border-radius:var(--r-lg);box-shadow:var(--shadow-md),0 0 50px var(--accent-soft)}
.bc-request textarea{padding:0;border:0;outline:none;box-shadow:none;background:transparent;color:var(--text);width:100%;min-width:0;max-height:32vh;font:inherit;resize:none;field-sizing:content}
.bc-request>textarea{font:400 var(--fs-title)/1.55 var(--font-ui);min-height:96px;resize:vertical}
.bc-request textarea::placeholder{color:var(--muted);opacity:1}
.bc-paths>summary{display:flex;align-items:center;gap:6px;width:max-content;max-width:100%;min-height:28px;list-style:none;cursor:pointer;color:var(--muted);font-size:var(--fs-ui)}
.bc-paths>summary::-webkit-details-marker{display:none}
.bc-paths[open]>summary>.ic:last-child{transform:rotate(180deg)}
.bc-paths[open]>summary{margin-bottom:6px}
.bc-paths>summary:hover{color:var(--text)}
.bn .nunheard:has(.nunheard-line[aria-expanded=false]) .nunheard-say{display:none}
.bn-pickset details{margin:0 auto 14px;max-width:62ch;overflow-wrap:anywhere}
.bn-pickset summary{cursor:pointer;color:var(--edt);line-height:26px}
.bc-linkline{display:flex;gap:8px;align-items:center;padding:10px 12px;color:var(--muted);background:var(--well);border-radius:var(--r-md);border:1px solid var(--line)}
.bc-linkline:focus-within{border-color:var(--accent-line);color:var(--accent-text)}
.bc-sendrow,.bc-pactions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.bc-sendrow>.btn{min-height:40px}
.bc-sendrow>.btn-primary{margin-left:auto}
.bc-count{margin-left:auto;color:var(--muted);font:500 var(--fs-small)/1.3 var(--font-ui)}
.bc-count:empty{display:none}
.bc-said{margin:0 0 8px;color:var(--text);font-size:var(--fs-read);overflow-wrap:anywhere}
.bc-linked-list{display:flex;flex-wrap:wrap;gap:8px}
.bc-linked{display:flex;align-items:center;gap:8px;min-width:0;max-width:min(310px,100%);padding:4px;border-radius:var(--r-md);color:var(--text);background:var(--surface-2);border:1px solid var(--line)}
.bc-linked-name{padding-right:6px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bc-pactions{justify-content:space-between;position:sticky;bottom:-18px;padding:14px 0;background:var(--surface-1);color:var(--muted)}
.bc-pitem[aria-pressed="true"]{position:relative;box-shadow:inset 0 0 0 2px var(--accent-line);background:var(--accent-soft)}
.bc-pitem[aria-pressed="true"]::after{content:'✓';position:absolute;right:6px;top:6px;display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--accent);color:var(--accent-ink)}
.bc-pnone{margin:0;padding:48px 20px;color:var(--muted);text-align:center}
/* the panel: Setup (the inputs the stage does not hold, the way as rows, More), Context (what the run reads) */
.bc-pane .ws-sgrows{gap:var(--bn-row-gap)}
.bc-pane .ws-sgrows>.ws-sfield{grid-template-columns:var(--bn-label-w) minmax(0,1fr)}
.bc-pane .ws-sfield input:not([type="radio"]):not([type="checkbox"]),.bc-pane .ws-qpick,.bc-pane .ws-pchip{height:var(--bn-ctl-h)}
.bc-ways{display:flex;flex-direction:column;gap:3px}
.bc-way{display:grid;grid-template-columns:16px minmax(0,1fr) auto;align-items:center;gap:3px 10px;width:100%;padding:8px 10px;border:0;border-radius:var(--r-md);background:transparent;color:var(--text);font:inherit;text-align:left;cursor:pointer}
.bc-way:hover{background:var(--surface-1)}
.bc-way.is-on{background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent-line)}
.bc-wayn{display:contents}
.bc-wayn b{grid-area:1/2;font-weight:600;line-height:1.3;overflow-wrap:anywhere}
.bc-way .bc-cost,.bc-paid{grid-area:1/3}
.bc-paid,.bc-readiness{display:inline-flex;gap:5px;align-items:center;font-size:var(--fs-small)}
.bc-paid{color:var(--edt);width:24px;height:24px;justify-content:center;border-radius:50%}
.bc-way:focus-visible .bc-paid,.bc-way:hover .bc-paid,.bc-paid:focus-visible,.bc-paid:hover{background:var(--surface-3);box-shadow:0 0 0 1px currentColor}
.bc-pane :focus{scroll-margin-block:6px}
@media(forced-colors:active){.bc-paid .ws-paid{border:1px solid ButtonText}}
.bc-readiness{grid-area:2/2/3/-1;color:var(--muted)}
.bc-way .bc-radio{grid-area:1/1}
.bc-wayn span{grid-area:3/2/4/-1;color:var(--muted);font-size:var(--fs-small);white-space:normal;overflow-wrap:anywhere}
.bc-radio{display:grid;place-items:center;width:16px;height:16px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--line-field)}
.bc-way.is-on .bc-radio{background:var(--accent);color:var(--accent-ink);box-shadow:none}
.bc-more>summary{min-height:28px;align-items:center;display:flex}
.bc-more[open]>summary{margin-bottom:var(--bn-row-gap)}
.bc-crow{display:grid;grid-template-columns:40px minmax(0,1fr) auto;align-items:center;gap:10px;min-height:48px}
.bc-crow>.ws-pic{border-radius:var(--r-sm);${CHECKER(8)}}
.bc-cmain{display:flex;flex-direction:column;gap:1px;min-width:0}
.bc-cmain b,.bc-cmain span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bc-cmain span{color:var(--muted);font-size:var(--fs-small)}
.bc-kept{display:flex;flex-wrap:wrap;gap:6px}
.bc-cadds{display:flex;align-items:center;gap:10px;min-height:48px}
.bc-cadd{display:grid;place-items:center;flex:none;width:40px;height:40px;padding:0;border:1.5px dashed var(--line-field);border-radius:var(--r-sm);background:transparent;color:var(--muted);cursor:pointer}
.bc-cadd:hover,.bc-cadd.is-over,.bc-cadd:focus-visible{border-color:var(--accent-line);color:var(--text)}
.bc-caddi{position:relative;display:grid;place-items:center}
.bc-caddp{position:absolute;right:-7px;bottom:-6px;display:grid;place-items:center;width:13px;height:13px;border-radius:50%;background:var(--accent);color:var(--accent-ink)}
.bc-caddp .ic{stroke-width:2.6}
.bc-panel>.insp-foot{flex-direction:column;align-items:stretch;gap:6px}
.bc-unchecked{display:inline-flex;align-items:center;gap:6px}
.bc-unchecked,.bc-needed{color:var(--edt);font-size:var(--fs-small)}
.bc-panel>.insp-foot{max-height:70%;overflow-y:auto}
.bc-outrow{display:grid;grid-template-columns:var(--bn-label-w) minmax(0,1fr);align-items:center;gap:10px;min-height:var(--bn-ctl-h)}
.bc-outrow+.bc-outrow{margin-top:6px}
.bc-outk{color:var(--muted);font-size:var(--fs-small);font-weight:600}
.bc-costline{display:flex;align-items:center;flex-wrap:wrap;gap:8px;color:var(--muted);font-size:var(--fs-small);overflow-wrap:anywhere}
.bc-costline:empty{display:none}
.bc-identified{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px}
.bc-owner{color:var(--muted);font-size:var(--fs-small);overflow-wrap:anywhere}
.bc-identified>.bc-costline:nth-child(2){margin-left:auto}
.bc-identified>.bc-costline:nth-child(3){flex-basis:100%}
#bc-earlier{border-top:1px solid var(--line);padding-top:6px}
@media (min-width:560px) and (max-width:900px) and (max-height:580px){
.bc-panel>.insp-foot:not([hidden]){display:grid;grid-template-columns:minmax(0,1fr) minmax(160px,28%);padding-block:6px;gap:4px 12px}
.bc-panel>.insp-foot>*{grid-column:1}
.bc-panel>.insp-foot>.bc-make{grid-column:2;grid-row:1/3;align-self:center}
#bc-earlier{padding-top:4px}
}
@media (min-width:680px) and (max-width:900px) and (max-height:500px){
.bc-panel.npanel:has(>.insp-foot:not([hidden])){display:grid;grid-template: auto minmax(0,1fr) / minmax(0,1fr) max(348px,48%)}
.bc-panel>.insp-foot:not([hidden]){display:flex;grid-column:2;grid-row:1/-1;max-height:none;border-top:none;border-left:1px solid var(--line);gap:4px;justify-content:safe center}
.bc-panel>.insp-foot>.bc-make{align-self:stretch;flex:0 0 auto}
}
.bc-costline b{color:var(--text);font-weight:600;min-width:0}
.bc-costline:has(.ws-paid){flex-wrap:nowrap;align-items:baseline}
.bc-costline .ws-paid{align-self:flex-start;flex:none}
.bc-costline .ws-goes{margin-left:auto}
.bc-err{margin:0;color:var(--rej);font-size:var(--fs-small)}
.bc-err[hidden]{display:none}
/* the pickers: the Library's things, a thing's takes by run */
.bc-picker{scroll-padding:12px 0 64px;width:min(600px,calc(100vw - 32px));max-height:min(640px,calc(100dvh - 48px));padding:16px 18px 18px;overflow:auto}
.bc-phead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px}
.bc-pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:8px}
.bc-pgrid+.btn{display:block;margin:12px auto 0}
.bc-pgrid>.bc-pempty{grid-column:1/-1}
.bc-pitem{display:flex;flex-direction:column;align-items:center;gap:6px;min-width:0;padding:10px 8px 8px;border:0;border-radius:var(--r-md);background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line);color:var(--text);font:600 var(--fs-small)/1.4 var(--font-ui);cursor:pointer}
.bc-pitem:enabled:hover{box-shadow:inset 0 0 0 1px var(--accent-line)}
.bc-pitem:disabled{cursor:default;background:var(--surface-1);color:var(--muted)}
.bc-pitem:disabled .ws-pic{opacity:.5}
.bc-pitem.is-missing{box-shadow:inset 0 0 0 1px var(--rej)}
.bc-pitem>span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bc-pitem>.bc-pname{display:-webkit-box;white-space:normal;text-align:center;overflow-wrap:anywhere;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.bc-pitem>.bc-pstage{margin-top:-3px;color:var(--muted);font-weight:500}
.bc-pitem .ws-pic{${CHECKER(8)};border-radius:var(--r-sm)}
.bc-pback{margin:0 0 10px}
.bc-pempty{margin:0;padding:24px 0;color:var(--muted);text-align:center}
.bn-newrun{gap:5px}
.ws-newrun{flex:none;gap:5px}
/* a narrow window: the strip row scrolls sideways, the panel goes under the stage */
@media (max-width:900px){
.bn{grid-template-columns:minmax(0,1fr);grid-template-rows:var(--top-h) var(--tools-h) minmax(0,1fr) 42dvh;grid-template-areas:"top" "tools" "stage" "panel"}
.bn-panel{box-shadow:none;border-top:1px solid var(--line)}
.bn-tools{padding:0 10px}
.bc .bn-tools{overflow-x:auto;scrollbar-width:none}
.bc .bn-tools::-webkit-scrollbar{display:none}
.bn-top{padding:0 10px}
.bn-top .shell-title,.bn-top .stamp,.bn-l{display:none}
.bn-top .top-actions{gap:6px}
:is(.bn-nc,.bn-why) span,.bn-picks-by{display:none}
.bn-top .btn{padding:0 10px}
.bn-picks{gap:16px}
.bn-cmp{gap:20px}
/* two sounds on a phone: play and the time */
.bn-cmpc>.bn-sound{height:150px}
.bn-cmpc .rv-ctl-in>:is(:nth-child(2),:nth-child(3),:nth-child(n+5)){display:none}
}
.bc[data-choose]{grid-template-columns:minmax(0,1fr);grid-template-rows:var(--top-h) minmax(0,1fr);grid-template-areas:"top" "stage"}
.bc[data-choose] .bn-tools,.bc[data-choose] .bn-panel{display:none}
@media (max-width:1199px){.bc-strip .bc-result,.bc-strip .bn-join:has(+.bc-result){display:none}}
@media (max-width:900px){
.bc-stage .bn-facts{display:none}
.bc-stage .bc-view{padding:12px var(--bn-x) 22px}
.bc-got.has-to{--bn-got-gap:14px}
.bc-ref .bc-x{opacity:1}
.bc-make .kbd,.bc-mid .pill{display:none}
.bc[data-choose] .bn-top .bn-l{display:inline}
}
@media (min-width:560px) and (max-width:900px) and (max-height:580px){
.bc-receipt{grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;padding:7px 0}
.bc-receipt>.btn{grid-column:2;grid-row:1/3;align-self:center}
}
@media (max-width:700px){
.bc-hero canvas{height:60px}
.bc-hero{margin-bottom:12px}
.bc-chead+.bc-composer{margin-top:20px}
.bc-sub{margin:10px 0 20px;font-size:var(--fs-ui)}
.bc-composer.bc-request{padding:14px;gap:12px}
.bc-request textarea{font-size:var(--fs-long)}
.bc-sendrow>.btn-primary{width:100%;min-height:44px}
.bc-count{flex-basis:100%;margin:0}
.bc-linked{width:100%}
.bc-first{gap:10px}
.bc-framebox{padding-top:3px}
.bc-actual{gap:4px}
.bc-sample{min-height:44px}
.bc-heading{gap:8px}
.bc-heading h1{font-size:18px}
.bc-heading-text span{font-size:12px}
.bc-entry{font-size:12px;padding:0 8px;gap:4px}
.bc-emblem{width:38px;height:38px}
.bc-emblem canvas{height:26px}
.bc-composer{padding:12px;gap:8px}
.bc-refs{padding-top:10px;gap:4px}
.bc-refs .btn{padding:0 8px;min-height:34px}
.bc-main .ws-sfield:first-child textarea{font-size:16px;min-height:48px}
}
/* the phone bar's menu of Studio and Assets */
.bn-nav{position:relative;display:none}
.bn-navmenu{position:absolute;z-index:60;top:calc(100% + 8px);right:0;display:flex;flex-direction:column;min-width:160px;padding:4px;border-radius:var(--r-md);background:var(--surface-1);box-shadow:0 0 0 1px var(--line-strong),var(--shadow-md)}
.bn-navmenu[hidden]{display:none}
.bn-navi{display:flex;align-items:center;gap:8px;height:34px;padding:0 10px;border-radius:var(--r-sm);color:var(--text);font-weight:600;text-decoration:none}
.bn-navi:hover,.bn-navi:focus-visible{background:var(--surface-2)}
@media (max-width:560px){
.bn-top :is(.bn-word,.bn-verdict small){max-width:52vw}
.bn-top .btn{height:34px;padding:0 9px}
.bn:not(.bc) .bn-back,.bn:not(.bc)>.bn-top>.bn-id{display:none}
.bn-nav{display:inline-flex}
/* two rows: the name, its run and its state's mark with the menu above; the decision that waits under them, at the right */
.bn:not(.bc){grid-template-rows:auto var(--tools-h) minmax(0,1fr) 42dvh}
.bn:not(.bc)>.bn-top.shell-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;column-gap:8px;row-gap:0;min-height:var(--top-h);padding:0 10px}
.bn:not(.bc)>.bn-top.shell-top:has(.tsep){padding-bottom:10px}
.bn:not(.bc)>.bn-top>.bn-mid{order:1;flex:1 1 0;min-width:0;height:var(--top-h)}
.bn:not(.bc)>.bn-top>.top-actions{display:contents}
.bn:not(.bc)>.bn-top .bn-nav{order:2}
.bn:not(.bc)>.bn-top .tsep{display:block;order:3;flex:0 0 100%;width:auto;height:0;margin:0;border:0;background:none}
.bn:not(.bc)>.bn-top>.top-actions>:not(.bn-nav):not(.tsep){order:4}
.bn-mid{gap:6px}
.bn-mid>[data-fk="bench-state"]{flex:none;padding:0 8px}
.bn-mid .bn-sw{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.bn-runchip{flex:0 1 auto;min-width:0;overflow:hidden}
.bn-runchip b{flex:0 1 auto;min-width:0;max-width:none;white-space:nowrap}
}
</style>`;
