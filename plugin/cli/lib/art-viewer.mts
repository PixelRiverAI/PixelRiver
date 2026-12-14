// PixelRiver's art viewer: its page code is artViewer (./art-viewer.page.mjs, sent to a page as source text, a review
// kind's `uses`), its styles ART_VIEWER_CSS below, from the UI kit's tokens, for any page that shows art to judge: a
// stage at whole-number scales with a pixel grid from ×8, four grounds (one a colour from ./colour-picker.mts) and a ×1
// tile. The approval of a result (./review-result.mts) shows it; the pick among takes can take it as it is.
import { CHECKER } from './ui-kit.mts';
export { artViewer } from './art-viewer.page.mjs';
export type { ArtCell, ArtCellChoice, ArtCellFacts, ArtControls, ArtControlsOpts, ArtGround, ArtMarksFacts, ArtMarksOpts, ArtPeek, ArtPrefs, ArtRect, ArtRulerSide, ArtSize, ArtStage, ArtSubject, ArtTick, ArtView, ArtViewerKit, ArtViewerOpts, ArtViewSpec } from './art-viewer.page.mjs';

/** The viewer's styles (plain CSS, no `<style>` tag): the page that shows it puts them in its own sheet. */
export const ART_VIEWER_CSS = `.av{display:grid;grid-template-columns:auto minmax(0,1fr);grid-template-areas:"top bar" "stage stage";align-items:center;gap:10px 16px;min-width:0}
.av-top{grid-area:top;display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:var(--h-sm)}
.av-switch{display:inline-flex;padding:2px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface-2)}
.av-seg{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 11px;border:0;border-radius:var(--r-sm);background:transparent;color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui);white-space:nowrap;cursor:pointer;transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.av-seg:hover{color:var(--text)}
.av-seg[aria-checked="true"]{background:var(--surface-1);color:var(--text);box-shadow:var(--shadow-sm),inset 0 -2px 0 var(--accent-line)}
.av.is-peek .av-switch{opacity:.55}
.av-extra{display:inline-flex;align-items:center;gap:6px;margin-left:auto}
.av-extra:empty{display:none}
.av-stage{grid-area:stage;position:relative;height:clamp(260px,52vh,540px);overflow:hidden;border:1px solid var(--line);border-radius:var(--r-md);outline:none;touch-action:none;transition:box-shadow var(--t-base) var(--ease),border-color var(--t-fast) var(--ease);${CHECKER(16)}}
.av-stage:focus-visible{border-color:var(--focus);box-shadow:var(--glow-cyan)}
.av-stage[data-ground="white"]{background:#fff}
.av-stage[data-ground="black"]{background:#000}
.av-stage[data-ground="custom"]{background:var(--av-custom)}
.av-stage[data-ground="own"]{background:var(--stage)}
.av-stage.can-pan{cursor:grab}
.av-stage.is-panning{cursor:grabbing}
.av-can{position:absolute;inset:0;display:block}
.av-tile{position:absolute;left:8px;bottom:8px;display:grid;place-items:center;min-width:28px;min-height:28px;padding:5px;border-radius:var(--r-sm);background:inherit;box-shadow:0 0 0 1px var(--pane-line),var(--shadow-sm);pointer-events:none}
.av-stage[data-ground="checker"] .av-tile{${CHECKER(8)}}
.av-tile canvas{display:block;image-rendering:pixelated}
.av-peek{position:absolute;top:8px;left:8px;max-width:calc(100% - 16px);padding:3px 9px;border-radius:var(--r-pill);background:var(--tag);color:#fff;font:600 var(--fs-small)/1.3 var(--font-ui);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none}
.av-bar{grid-area:bar;display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px 14px}
.av-grounds{position:relative;display:flex;gap:6px;transition:opacity var(--t-fast) var(--ease)}
.av-grounds.is-off .av-sw{opacity:.4;pointer-events:none}
.av-sw{position:relative;display:grid;place-items:center;width:var(--h-sm);height:var(--h-sm);padding:0;border:1px solid var(--line-strong);border-radius:var(--r-md);cursor:pointer;transition:transform var(--t-fast) var(--ease-pop),box-shadow var(--t-base) var(--ease)}
.av-sw:hover{transform:translateY(-1px)}
.av-sw[aria-checked="true"]{border-color:transparent;box-shadow:0 0 0 2px var(--surface-1),0 0 0 4px var(--accent-line)}
.av-sw.s-checker{${CHECKER(8)}}
.av-sw.s-white{background:#fff}
.av-sw.s-black{background:#000}
.av-sw.s-custom{background:var(--av-custom,#4f46e5);color:#fff}
.av-sw.s-custom svg{filter:drop-shadow(0 0 1px rgba(0,0,0,.8))}
.av-grounds .cp{left:0;top:calc(100% + 10px)}
.av-zoom{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.av-k{min-width:46px;text-align:center;font:700 var(--fs-ui)/1 var(--font-code);font-variant-numeric:tabular-nums;color:var(--text)}
.av-zoom .btn[aria-pressed="true"]{border-color:var(--accent-line);color:var(--accent-text)}
.av-marks{display:inline-flex;align-items:center;gap:4px;margin-left:6px}
.av-marks[hidden]{display:none}
.av-gsplit{position:relative;display:inline-flex}
.av-gsplit>.av-grid{border-top-right-radius:0;border-bottom-right-radius:0}
.av-gsplit>.av-gcaret{width:18px;margin-left:-1px;border-top-left-radius:0;border-bottom-left-radius:0}
.av-marks .btn[aria-pressed="true"]{border-color:var(--accent-line);color:var(--accent-text)}
.av-marks .av-grid.is-idle{opacity:.55}
.av-gmenu{position:absolute;z-index:30;top:calc(100% + 6px);right:0;display:flex;flex-direction:column;min-width:112px;padding:4px;border-radius:var(--r-md);background:var(--surface-1);box-shadow:0 0 0 1px var(--line-strong),var(--shadow-md)}
.av-gmenu[hidden]{display:none}
.av-gi{display:flex;align-items:center;gap:6px;height:28px;padding:0 10px 0 6px;border:0;border-radius:var(--r-sm);background:transparent;color:var(--text);font:600 var(--fs-small)/1 var(--font-ui);text-align:left;white-space:nowrap;cursor:pointer}
.av-gi:hover,.av-gi:focus-visible{background:var(--surface-2);outline:none}
.av-gi.is-on{color:var(--accent-text)}
.av-gi[aria-disabled="true"]{opacity:.4;cursor:default}
.av-gck{display:inline-grid;place-items:center;width:14px}
.av-box{position:absolute;pointer-events:none}
.av-mk{position:relative;display:inline-flex;flex:none;vertical-align:top}
.av-gl{position:absolute;inset:0;display:block}
.av-rp{position:absolute;display:block;pointer-events:none}
.av-rp[hidden],.av-rep[hidden]{display:none}
.av-ruler{position:absolute;overflow:visible;pointer-events:none}
.av-ruler .t{stroke:var(--muted);stroke-width:1.5}
.av-ruler .bar{stroke:var(--accent-line);stroke-width:2.5;stroke-linecap:round}
.av-ruler text{fill:var(--muted);font:500 11px var(--font-code);paint-order:stroke;stroke:var(--surface-1);stroke-width:3px;stroke-linejoin:round}
.av-ruler text.end{fill:var(--text);font-weight:600}
.av-ruler text.unit{fill:var(--muted);font-size:10px;font-weight:600}
.av-seg.is-icon{padding:0 8px}
.av-usplit>.av-rul:has(+.av-ucaret:not([hidden])){border-top-right-radius:0;border-bottom-right-radius:0}
.av-ucaret[hidden]{display:none}
.av-subjbox[hidden]{display:none}
.av-subjbox{--av-sink:#38bdf8;--av-shalo:rgba(0,0,0,.8)}
.av-subjbox[data-ink="dark"]{--av-sink:#4f46e5;--av-shalo:rgba(255,255,255,.9)}
.av-subj{position:absolute;box-sizing:border-box;border:1px solid var(--av-sink);box-shadow:0 0 0 1px var(--av-shalo)}
.av-subj b{position:absolute;padding:2px 4px;border-radius:4px;background:var(--av-shalo);color:var(--av-sink);font:600 11px/1 var(--font-code);font-variant-numeric:tabular-nums;white-space:nowrap}
.av-subj .av-sbw{left:50%;bottom:calc(100% + 5px);transform:translateX(-50%)}
.av-subj .av-sbh{left:calc(100% + 6px);top:50%;transform:translateY(-50%)}
@media (max-width:560px){.av{grid-template-columns:minmax(0,1fr);grid-template-areas:"top" "stage" "bar"}.av-stage{height:clamp(240px,72vw,360px)}.av-bar{justify-content:flex-start}.av-grounds .cp{top:auto;bottom:calc(100% + 10px)}}`;
