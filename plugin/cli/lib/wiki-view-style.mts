// The wiki viewer's shell styles (./wiki-view.page.mjs draws the DOM they dress): the frame and its layout per size
// class, the night bar with the strip and the search, the nav, the cover and the openers, the article's header and its
// prose, the end matter, the landing marks, the states, the sheets and popovers. Kit tokens only (the night tokens on
// what is night in both themes). Dark first: every surface is a token, so the light theme follows. The media module's
// styles are ./wiki-media-style.mts, the asking module's ./wiki-ask-style.mts; Home (./home-page.mts) puts the three in
// its page after the reviews' styles, this one first.
//
// The layout (design section 2): the window's size class sets five tracks on `.wk` (nav, gap, the reading measure,
// gap, the margin), which the bar's inner row and the layout's grid both read, so the bar lines up with the page under
// it. W from 1360 px: 248 · 48 · 68ch · 48 · 320; L from 1100: 200 · 32 · min(68ch, 600px) · 40 · 260; T from 600: the
// measure, a 16 px gap and a 56 px pin gutter, centred; P: one column. A folded nav keeps the column where it was. The
// grid's second row is the page's foot (the bottom block's room and a margin), not a padding: the nav spans both rows,
// so it sticks under the bar to the page's last pixel, and the column's arrival never lengthens the page.
//
// A heading with a meter (a milestone of the plan): its title, the asking module's tools after its last word, then
// the meter at the column's right edge on the first line; on a phone the title has its lines, then the meter, with
// the tools ending the meter's line.
//
// While the wiki shows, `html.wk-on` pads the document's scrolling at the bottom by the bottom block (`--wk-sb`, set from
// the block's height), and everything in the view keeps a scroll margin of the bar's height: what the keyboard focuses
// never hides under either. The top is a margin on the view's own parts, never a padding of the document: a padding
// would scroll the page away whenever a control of the sticky bar takes the focus. A heading's margin adds the rest of
// its place under the bar. The skip link, first in the keyboard's way into the bar, is fixed to the window for the same
// reason: Tab from the browser into a page read far down never takes the reader back to its top.
//
// The keys' hints (the ask's E or F2, the search's slash, the shortcuts button) show where a key can be pressed: they
// hide on a touch screen with nothing that hovers or points finely (the kit hides every keycap on a coarse pointer),
// and come back whenever a fine pointer or one that hovers is there too: a tablet with a keyboard and a trackpad. Their
// keys stay named to assistive tech by the controls' aria-keyshortcuts.
//
// A table of four columns or fewer stacks where the kit's `.stack` does (560 px and under): each row a block, each
// cell its head's label beside its value. The label keeps a column of its own (124 px, or 40% of a narrower card) and
// wraps in it, so however long it is it never runs into its value, and the cell is as tall as the longer of the two.
// From 561 px every table is a table, its cells padded as on a tablet.
//
// The panel host is a layer of no size at the frame's top left: what the asking module places in it (the right panel,
// the block ask's ✎) measures from the frame, and waits at the frame's top until it is placed, never under the page's
// end (where it lengthened the page).
//
// The shell's popover (a note, the outline at T, recently changed) stacks over the page and its bar, under the media
// module's preview of a chip in it (30) and under Look closer and the note kit (40), which a note's picture opens over
// it: the popover stays there, under them, until they close.
import { NIGHT } from './note-kit.mts';

export const WIKI_CSS = `<style>
.wk{position:relative;display:flex;flex-direction:column;min-height:100dvh;font-size:var(--fs-ui);--wk-bottom:0px;--wk-pad:var(--sp-4);--wk-navw:0px;--wk-nav:0px;--wk-g1:0px;--wk-measure:100%;--wk-g2:0px;--wk-margin:0px}
@media (min-width:600px){.wk{--wk-pad:var(--sp-5);--wk-measure:68ch;--wk-g2:16px;--wk-margin:56px}}
@media (min-width:1100px){.wk{--wk-navw:200px;--wk-nav:200px;--wk-g1:32px;--wk-measure:min(68ch,600px);--wk-g2:40px;--wk-margin:260px}}
@media (min-width:1360px){.wk{--wk-navw:248px;--wk-nav:248px;--wk-g1:48px;--wk-measure:68ch;--wk-g2:48px;--wk-margin:320px}}
@media (max-width:599px){html.wk-on,.wk{--top-h:52px}}
html.wk-on{--wk-sb:0px;scroll-padding-bottom:calc(var(--wk-sb) + var(--sp-3))}
:where(.wk-content) *{scroll-margin-bottom:var(--sp-5);scroll-margin-top:calc(var(--top-h) + var(--sp-3))}
:where(.wk) button{margin:0;padding:0;border:0;border-radius:0;background:none;color:inherit;font:inherit;text-align:inherit;cursor:pointer}
:where(.wk) button:disabled{cursor:default}
:where(.wk) :is(h1,h2,h3,h4,h5,h6,p,figure,blockquote,dl,dd){margin:0}
:where(.wk) :is(ul,ol){margin:0;padding:0;list-style:none}
:where(.wk) a{color:inherit;text-decoration:none}
.wk .grow{flex:1 1 auto}
.wk-skip{position:fixed;left:var(--sp-3);top:calc(-1 * var(--sp-7));z-index:60;padding:var(--sp-2) var(--sp-4);border-radius:var(--r-md);background:var(--accent);color:var(--accent-ink);font-weight:600;box-shadow:var(--shadow-md);transition:top var(--t-fast) var(--ease)}
.wk-skip:focus{top:var(--sp-2)}
.wk-navfoot:empty,.wk-panelhost:empty,.wk-dockslot:empty,.wk-overlay:empty{display:none}
.wk>.wk-panelhost{position:absolute;top:0;left:0;width:0;height:0}

.wk-bar{position:sticky;top:0;z-index:20;flex:none;color-scheme:dark;${NIGHT};background:var(--bar-bg);color:var(--bar-text)}
.wk-bar::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--strip)}
.wk-bar-in{display:flex;align-items:center;gap:var(--sp-3);width:100%;max-width:calc(var(--wk-navw) + var(--wk-g1) + var(--wk-measure) + var(--wk-g2) + var(--wk-margin) + 2 * var(--wk-pad));height:var(--top-h);margin:0 auto;padding:0 var(--wk-pad) 2px;font-size:var(--fs-long)}
.wk-id{display:flex;align-items:center;gap:10px;flex:0 0 auto;min-width:0;max-width:24rem;color:var(--bar-strong)}
.wk-bar.is-tight .wk-id{flex-shrink:1}
.wk-id .pr-mark{flex:none}
.wk-gt{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:700 var(--fs-title)/1.2 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
.wk-home{display:inline-flex;align-items:center;gap:6px;flex:none;height:var(--h-lg);padding:0 14px 0 10px;border:1px solid var(--bar-line);border-radius:var(--r-pill);background:var(--bar-fill);color:var(--bar-strong);font:600 var(--fs-ui)/1 var(--font-ui);transition:background var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease)}
.wk-home:hover{border-color:var(--line-field);background:var(--surface-3)}
.wk-where{display:flex;align-items:center;gap:var(--sp-3);flex:0 1 auto;min-width:3.5em;color:var(--bar-text);font:600 var(--fs-ui)/1.2 var(--font-ui)}
.wk-where.is-page{flex-shrink:8;min-width:0}
.wk-where.is-cramped{display:none}
.wk-wt{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;animation:wk-fade var(--t-base) var(--ease)}
.wk-recon{display:inline-flex;align-items:center;gap:6px;flex:none;font-weight:400}
.wk-recon i{width:6px;height:6px;border-radius:50%;background:var(--bar-text)}
.wk-searchslot{display:flex;flex:0 1 26rem;min-width:12rem}
.wk-search{position:relative;display:flex;align-items:center;flex:1 1 auto;min-width:0}
.wk-sic{position:absolute;left:13px;color:var(--bar-text);pointer-events:none}
.wk-search .kbd{position:absolute;right:10px;pointer-events:none}
.wk-sinput{width:100%;height:var(--h-lg);padding:0 38px 0 38px;border:1px solid var(--bar-line);border-radius:var(--r-pill);background:var(--bar-fill);color:var(--bar-strong);font:400 var(--fs-ui)/1 var(--font-ui);transition:border-color var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease),background var(--t-fast) var(--ease)}
.wk-sinput::placeholder{color:var(--bar-text)}
.wk-sinput::-webkit-search-cancel-button{display:none}
.wk-sinput:hover{border-color:var(--line-field)}
.wk-sinput:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-color:var(--accent-line);box-shadow:var(--glow-cyan)}
.wk-search:focus-within .kbd{opacity:0}
.wk-barbtn{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex:none;height:var(--h-lg);min-width:var(--h-lg);padding:0 12px;border-radius:var(--r-pill);color:var(--bar-text);font:600 var(--fs-ui)/1 var(--font-ui);transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.wk-barbtn:hover{background:var(--bar-fill);color:var(--bar-strong)}
.wk-bariconbtn{padding:0}
.wk-tonly,.wk-onpage{display:none}
.wk-reqbtn{position:relative;display:inline-flex;align-items:center;gap:8px;flex:none;height:var(--h-lg);padding:0 8px 0 12px;border:1px solid var(--bar-line);border-radius:var(--r-pill);background:var(--bar-fill);color:var(--bar-strong);font:600 var(--fs-ui)/1 var(--font-ui);transition:border-color var(--t-fast) var(--ease),background var(--t-fast) var(--ease)}
.wk-reqbtn:not(:has(.num)){padding-right:14px}
.wk-reqbtn:hover{border-color:var(--line-field);background:var(--surface-3)}
.wk-reqbtn.has-q{border-color:var(--tgt-line);color:var(--tgt)}
.wk-reqbtn .num,.wk-thumb .num{min-width:20px;height:20px;padding:0 6px;border-radius:var(--r-pill);background:var(--surface-2);box-shadow:none;color:var(--muted);font-size:var(--fs-micro)}
.wk-qpulse{flex:none;width:8px;height:8px;margin:0 -2px;border-radius:50%;background:var(--tgt);animation:wk-ping 1.4s var(--ease) 3}
@keyframes wk-ping{0%{box-shadow:0 0 0 0 var(--tgt-line)}70%{box-shadow:0 0 0 8px rgba(0,0,0,0)}100%{box-shadow:0 0 0 0 rgba(0,0,0,0)}}
.wk-load{position:absolute;left:0;right:0;top:100%;height:2px;overflow:hidden;pointer-events:none}
.wk-load::before{content:"";position:absolute;top:0;bottom:0;left:0;width:40%;background:var(--bar-live);box-shadow:var(--bar-glow);animation:wk-load 1.1s var(--ease) infinite}
@keyframes wk-load{from{transform:translateX(-100%)}to{transform:translateX(250%)}}
.wk-off{flex:none}
.wk-off:empty{display:none}
.wk-off{font-size:var(--fs-long)}
.wk-off .notice{--wk-in:max(var(--wk-pad),calc((100% - var(--wk-navw) - var(--wk-g1) - var(--wk-measure) - var(--wk-g2) - var(--wk-margin)) / 2 + var(--wk-pad)));margin:0;padding-left:calc(var(--wk-in) + 30px);border-width:0 0 1px;border-radius:0}
.wk-off .notice::before{border-radius:0}
.wk-off .notice.has-ic>svg.ic{left:var(--wk-in)}
.wk-off .notice>p{margin:0;max-width:96ch;font-size:var(--fs-ui)}
.wk-off .notice b{font-weight:400;color:var(--muted)}

.wk-layout{display:grid;grid-template-columns:var(--wk-nav) var(--wk-g1) minmax(0,var(--wk-measure)) var(--wk-g2) var(--wk-margin);grid-template-rows:auto calc(var(--wk-bottom) + var(--sp-7));justify-content:center;align-items:start;flex:1 1 auto;width:100%;padding:var(--sp-6) var(--wk-pad) 0;font-size:var(--fs-long)}
.wk-layout.is-folded{--wk-nav:56px;padding-left:calc(var(--wk-pad) + var(--wk-navw) - 56px)}
.wk-col{grid-column:3;grid-row:1;position:relative;min-width:0;outline:none}
.wk-col.wk-rise{animation:wk-rise var(--t-base) var(--ease)}
@keyframes wk-rise{from{opacity:0;transform:translateY(6px)}}
@keyframes wk-fade{from{opacity:0}}
.wk-wide{position:relative;width:calc(100% + var(--wk-g2) + var(--wk-margin));max-width:none}
.wk-span{width:calc(100% + var(--wk-g2) + var(--wk-margin))}
@media (max-width:599px){.wk .wk-wide,.wk .wk-bleed{width:calc(100% + 2 * var(--wk-pad));margin-left:calc(-1 * var(--wk-pad));margin-right:calc(-1 * var(--wk-pad))}.wk .wk-span{width:auto}}

.wk-nav{grid-column:1;grid-row:1 / span 2;position:sticky;top:var(--top-h);display:flex;flex-direction:column;height:calc(100dvh - var(--top-h));margin-top:calc(-1 * var(--sp-6));border-right:1px solid var(--line-soft);font-size:var(--fs-small)}
.wk-navin{display:flex;flex-direction:column;flex:1 1 auto;min-height:0}
.wk-navhead{display:flex;align-items:center;gap:var(--sp-1);flex:none;padding:var(--sp-4) var(--sp-3) var(--sp-2) 0}
.wk-findbox{position:relative;flex:1 1 auto;min-width:0}
.wk-findic{position:absolute;left:11px;top:50%;margin-top:-7px;color:var(--faint);pointer-events:none}
.wk .wk-find{height:var(--h-lg);padding:0 var(--sp-2) 0 32px;border-radius:var(--r-pill);font:400 var(--fs-ui)/1 var(--font-ui);box-shadow:none}
.wk-find::-webkit-search-cancel-button{display:none}
.wk-foldbtn{flex:none;color:var(--faint)}
.wk-navscroll{position:relative;flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 var(--sp-3) var(--sp-6) 0;scroll-padding:calc(var(--sp-4) + var(--sp-1)) 0 calc(var(--sp-6) + var(--sp-2));scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.wk-navscroll.is-down{-webkit-mask-image:linear-gradient(rgba(0,0,0,0),#000 var(--sp-4));mask-image:linear-gradient(rgba(0,0,0,0),#000 var(--sp-4))}
.wk-nav:has(.wk-navfoot:not(:empty)) .wk-navscroll{-webkit-mask-image:linear-gradient(#000 calc(100% - var(--sp-6)),rgba(0,0,0,0));mask-image:linear-gradient(#000 calc(100% - var(--sp-6)),rgba(0,0,0,0))}
.wk-nav:has(.wk-navfoot:not(:empty)) .wk-navscroll.is-down{-webkit-mask-image:linear-gradient(rgba(0,0,0,0),#000 var(--sp-4),#000 calc(100% - var(--sp-6)),rgba(0,0,0,0));mask-image:linear-gradient(rgba(0,0,0,0),#000 var(--sp-4),#000 calc(100% - var(--sp-6)),rgba(0,0,0,0))}
.wk-navbar{position:absolute;left:0;top:0;z-index:1;width:2px;height:0;border-radius:var(--r-pill);background:var(--accent-text);opacity:0;pointer-events:none}
.wk-navbar.on{opacity:1}
.wk-navbar.is-slide{transition:transform var(--t-base) var(--ease),height var(--t-base) var(--ease),opacity var(--t-fast)}
.wk-ng{margin-top:var(--sp-3)}
.wk-ng:first-child{margin-top:var(--sp-1)}
.wk-ngh{display:flex;align-items:center;gap:var(--sp-2);width:100%;min-height:30px;padding:0 var(--sp-2) 0 var(--sp-3);border-radius:var(--r-md);color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase;transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.wk-ngh:hover{background:var(--hover);color:var(--text)}
.wk-ngh .chev{margin-left:auto;color:var(--faint);transform:rotate(-90deg);transition:transform var(--t-base) var(--ease)}
.wk-ngh[aria-expanded="true"] .chev{transform:none}
.wk-ngn{color:var(--faint);letter-spacing:0;font-variant-numeric:tabular-nums}
.wk-ngh.is-sub{min-height:28px;padding-left:var(--sp-3);text-transform:none;letter-spacing:0;font:600 var(--fs-small)/1.3 var(--font-ui)}
.wk-ngi{color:var(--faint)}
.wk-nrows{margin-top:2px}
.wk-sub .wk-nrows{margin-left:var(--sp-3);padding-left:var(--sp-2);border-left:1px solid var(--line-soft)}
.wk-navrow{position:relative;display:flex;flex-wrap:wrap;align-items:flex-start;gap:2px var(--sp-2);padding:6px var(--sp-2) 6px var(--sp-3);border-radius:var(--r-md);color:var(--text);line-height:1.4;transition:background var(--t-fast) var(--ease)}
.wk-navrow:hover{background:var(--hover)}
.wk-navrow[aria-current="page"]{background:var(--accent-soft);font-weight:600}
.wk-navrow.is-old .wk-nt{color:var(--faint)}
.wk-nt{flex:1 1 0;max-width:100%;overflow-wrap:break-word}
.wk-nm{display:inline-flex;align-items:center;gap:6px;flex:none;min-height:1.4em;margin-left:auto}
.wk-ntime,.wk-mk{color:var(--faint);font:400 var(--fs-micro)/1 var(--font-ui);white-space:nowrap;font-variant-numeric:tabular-nums}
.wk-new{flex:none;width:6px;height:6px;border-radius:50%;background:var(--live)}
.wk-qdot{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 5px;border-radius:var(--r-pill);background:var(--tgt-soft);box-shadow:inset 0 0 0 1px var(--tgt-line);color:var(--tgt);font:700 var(--fs-micro)/1 var(--font-ui)}
.wk-nnum{min-width:18px;height:18px;padding:0 5px;border-radius:var(--r-pill);background:var(--surface-2);box-shadow:none;color:var(--muted);font-size:var(--fs-micro)}
.wk-navmore{display:inline-flex;align-items:center;gap:4px;margin:2px 0 0;padding:6px var(--sp-3);border-radius:var(--r-md);color:var(--link);font-weight:600}
.wk-navmore:hover{background:var(--hover)}
.wk-nomatch{padding:var(--sp-3);color:var(--muted);line-height:1.5}
.wk-nomatch .linkbtn{margin:var(--sp-1) 0 0 -6px;color:var(--link)}
.wk-outline{position:relative;margin:2px 0 var(--sp-2) var(--sp-4);padding-left:var(--sp-2);--wk-read:0}
.wk-outline::before,.wk-outline::after{content:"";position:absolute;left:0;top:4px;bottom:4px;width:1px;background:var(--line)}
.wk-outline::after{width:2px;margin-left:-.5px;border-radius:var(--r-pill);background:var(--accent-text);transform:scaleY(var(--wk-read));transform-origin:top;transition:transform var(--t-fast) linear}
.wk-outline a{display:block;padding:4px var(--sp-2);border-radius:var(--r-sm);color:var(--muted);line-height:1.35;font-weight:400;transition:color var(--t-fast) var(--ease),background var(--t-fast) var(--ease)}
.wk-outline a.l3{padding-left:var(--sp-5)}
.wk-outline a:hover{background:var(--hover);color:var(--text)}
.wk-outline a.is-on{color:var(--text);font-weight:600}
.wk-outline.is-alone{margin:var(--sp-1) 0 0}
.wk-strip{display:none}
.wk-nav.is-folded .wk-navhead,.wk-nav.is-folded .wk-navscroll{display:none}
.wk-nav.is-folded .wk-strip{display:flex;flex-direction:column;align-items:center;gap:var(--sp-2);padding:var(--sp-4) var(--sp-2) var(--sp-4) 0}
.wk-nav.is-folded .wk-strip .btn{color:var(--muted)}
@media (min-width:1100px) and (max-width:1359px){.wk-nav{font-size:var(--fs-micro)}.wk-navrow{font-weight:600}.wk-navrow[aria-current="page"]{font-weight:700}.wk-outline a{font-weight:500}}
@media (max-width:1099px){.wk-nav{display:none}}

.wk-updbox{position:sticky;top:calc(var(--top-h) + var(--sp-3));z-index:6;display:flex;justify-content:center;height:0}
.wk-updated{display:inline-flex;align-items:center;gap:var(--sp-2);height:var(--h-lg);padding:0 var(--sp-4);border:1px solid var(--info-line);border-radius:var(--r-pill);background:linear-gradient(var(--info-soft),var(--info-soft)),var(--surface-1);box-shadow:var(--shadow-md);color:var(--text);font:600 var(--fs-ui)/1 var(--font-ui);animation:wk-drop var(--t-base) var(--ease)}
.wk-updated b{color:var(--info)}
@keyframes wk-drop{from{opacity:0;transform:translateY(-8px)}}
.wk-jumpbox{position:sticky;bottom:calc(var(--wk-bottom) + var(--sp-5));z-index:6;display:flex;justify-content:center;height:0}
.wk-jump{display:inline-flex;align-items:center;gap:var(--sp-2);height:var(--h-lg);padding:0 var(--sp-3) 0 var(--sp-4);border:1px solid var(--info-line);border-radius:var(--r-pill);background:linear-gradient(var(--info-soft),var(--info-soft)),var(--surface-1);box-shadow:var(--shadow-md);color:var(--text);font:600 var(--fs-ui)/1 var(--font-ui);transform:translateY(-100%);animation:wk-fade var(--t-base) var(--ease)}

.wk-head{margin:0 0 var(--sp-6);padding-bottom:var(--sp-5);border-bottom:1px solid var(--line-soft)}
.wk-head.is-lead{margin-bottom:var(--sp-5);padding-bottom:var(--sp-4)}
.wk-eyerow{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-3);min-height:var(--h-md);margin-bottom:var(--sp-3)}
.wk-crumb{display:inline-flex;min-height:24px;align-items:center;gap:4px;min-width:0;color:var(--muted);transition:color var(--t-fast) var(--ease)}
a.wk-crumb:hover{color:var(--text)}
.wk-askbtn{flex:none;font-size:var(--fs-ui)}
.wk-askbtn .kbd{margin-left:2px}
.wk:not(.wk-noletters) .wk-askbtn .wk-kf,.wk.wk-noletters .wk-askbtn .wk-kl{display:none}
.wk-title{margin:0;font:700 var(--fs-display)/1.05 var(--font-brand);letter-spacing:-.03em;word-spacing:-.22em;text-wrap:balance;overflow-wrap:break-word;outline:none;scroll-margin-top:calc(var(--top-h) + 2 * var(--sp-3))}
.wk-head.is-lead .wk-title{font-size:var(--fs-head)}
.wk-dek{max-width:60ch;margin:var(--sp-3) 0 0;color:var(--muted);font:400 var(--fs-title)/1.5 var(--font-ui);text-wrap:pretty;overflow-wrap:anywhere}
.wk-byline{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);margin-top:var(--sp-4);color:var(--muted);font:400 var(--fs-small)/1.4 var(--font-ui)}
.wk-head.is-lead .wk-byline{margin-top:0}
.wk-head.is-lead .wk-eyerow{margin:0}
.wk-head.is-lead .wk-title+.wk-eyerow{margin-top:var(--sp-3)}
.wk-sep{color:var(--faint)}
.wk-pillbtn{cursor:pointer;transition:filter var(--t-fast) var(--ease)}
.wk-pillbtn:hover{filter:brightness(1.12)}
.wk-band{margin:var(--sp-4) 0 0;font-size:var(--fs-ui)}
.wk-band>p{margin:0}
.wk-band .wk-a{margin-left:4px;color:var(--link);text-decoration:underline;text-underline-offset:3px}
.wk-tip{align-items:center;margin:0 0 var(--sp-5);font-size:var(--fs-ui)}
.wk-tip>p{flex:1 1 auto;margin:0}
.wk-tip .btn{flex:none}

.wk-prose{position:relative;color:var(--text);font-size:var(--fs-long);line-height:1.7;overflow-wrap:break-word}
.wk-prose>:first-child{margin-top:0}
.wk-prose p{margin:0 0 1.1em;text-wrap:pretty;hyphens:auto}
.wk-prose :is(code,.wk-hex,.wk-file,.wk-gap,a){hyphens:manual}
.wk-prose h1,.wk-prose h2{margin:2.6em 0 .7em;padding-top:var(--sp-5);border-top:1px solid var(--line-soft);font:700 var(--fs-head)/1.2 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.wk-prose>h1:first-child,.wk-prose>h2:first-child{padding-top:0;border-top:0}
.wk-prose h3{margin:2.2em 0 .5em;font:700 var(--fs-title)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
.wk-prose h4{margin:1.8em 0 .4em;font:650 var(--fs-long)/1.4 var(--font-ui)}
.wk-prose h5,.wk-prose h6{margin:1.6em 0 .4em;color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}
.wk-prose .wk-h{display:flex;flex-wrap:nowrap;align-items:baseline;column-gap:var(--sp-3);scroll-margin-top:calc(var(--top-h) + 2 * var(--sp-3));outline:none}
.wk-ht{flex:0 1 auto;min-width:0}
.wk-h>.wk-meter{order:1;flex:none}
.wk-prose .wk-h:has(>.wk-meter)>:not(.wk-ht,.wk-meter){order:1}
.wk-prose .wk-h:has(>.wk-meter)>.wk-meter{order:2}
.wk-prose strong{font-weight:650}
.wk-prose s{color:var(--faint)}
.wk-prose code.code{font-size:.86em;overflow-wrap:anywhere}
.wk-prose a.wk-a{color:var(--link);text-decoration:underline;text-decoration-thickness:1px;text-decoration-color:var(--line-strong);text-underline-offset:3px;transition:text-decoration-color var(--t-fast) var(--ease)}
.wk-prose a.wk-a:hover{text-decoration-color:var(--link)}
.wk-misslink{color:var(--edt);text-decoration:underline dashed var(--edt-line);text-decoration-thickness:1px;text-underline-offset:3px}
.wk-misslink:hover{text-decoration-color:var(--edt)}
.wk svg.wk-lic{display:inline-block;margin-left:3px;vertical-align:-.08em;opacity:.8}
.wk-file{display:inline-flex;align-items:center;gap:4px;vertical-align:baseline}
.wk-hex{white-space:nowrap}
.wk-sw{display:inline-block;width:.9em;height:.9em;margin-right:.3em;border-radius:var(--r-sm);box-shadow:inset 0 0 0 1px var(--line-strong);vertical-align:-.1em}
.wk-palbtn{margin:-.5em 0 1.4em -6px;color:var(--link)}
.wk-prose ul,.wk-prose ol{margin:0 0 1.1em;padding-left:1.35em}
.wk-prose>ul,.wk-prose>ol{padding-left:0}
.wk-prose ul.wk-list>li{position:relative}
.wk-prose ul.wk-list>li::before{content:"";position:absolute;left:-1em;top:.72em;width:5px;height:5px;border-radius:50%;background:var(--faint)}
.wk-prose ol.wk-list>li{list-style:decimal outside}
.wk-prose ol.wk-list>li::marker{color:var(--muted);font-variant-numeric:tabular-nums}
.wk-prose li+li{margin-top:.4em}
.wk-li>p{margin:0}
.wk-li>p+p,.wk-li>p+.wk-code,.wk-li>*+.wk-table{margin-top:.6em}
.wk-li>ul,.wk-li>ol{margin:.4em 0 0}
.wk-prose ul.wk-tasks{padding-left:0}
.wk-prose>ul.wk-tasks{margin-left:calc(-1.5em - .5em)}
.wk-prose li.wk-task,.wk-prose li.wk-plain{display:grid;grid-template-columns:1.5em minmax(0,1fr);column-gap:.5em}
.wk-prose .wk-tasks>li+li{margin-top:.55em}
.wk-tick{display:flex;align-items:center;justify-content:center;height:1.7em;color:var(--faint)}
.wk-plain>.wk-tick::before{content:"";width:5px;height:5px;border-radius:50%;background:var(--faint)}
.wk-task.t-done .wk-tick{color:var(--acc)}
.wk-task.t-way .wk-tick{color:var(--edt)}
.wk-task.t-drop>.wk-li{color:var(--muted);text-decoration:line-through;text-decoration-color:var(--faint)}
.wk-ttl{font-weight:600}
.wk-ev{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:.45em 0 0}
.wk-evmore{display:inline-flex;align-items:center;height:24px;padding:0 8px;border-radius:var(--r-pill);background:var(--surface-2);color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui)}
.wk .wk-howbtn{display:inline-flex;width:auto;height:28px;margin:.35em 0 0 -8px;font-size:var(--fs-small)}
.wk-how{margin:.25em 0 .2em;padding:var(--sp-2) 0 var(--sp-2) var(--sp-3);border-left:2px solid var(--line);color:var(--muted);font-size:var(--fs-ui);line-height:1.55}
.wk-how p{margin:0}
.wk-how p+p{margin-top:.5em}
.wk-runin{display:inline;margin-right:.2em;color:var(--muted)}
.wk-left{margin:.5em 0 0;font-size:var(--fs-ui);line-height:1.5}
.wk-left>span{min-width:0}
.wk-meter{display:inline-flex;align-items:center;gap:var(--sp-2);margin-left:auto;color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui);letter-spacing:0;word-spacing:0;white-space:nowrap;font-variant-numeric:tabular-nums}
.wk-meter-bar{position:relative;width:96px;height:4px;overflow:hidden;border-radius:var(--r-pill);background:var(--surface-3);--wk-p:0}
.wk-meter-bar::after{content:"";position:absolute;inset:0;border-radius:var(--r-pill);background:var(--acc);transform:scaleX(var(--wk-p));transform-origin:left}
.wk-bq{margin:0 0 1.2em;padding:.1em 0 .1em 1.1em;border-left:3px solid var(--line-strong);color:var(--muted)}
.wk-bq p{margin:0 0 .6em}
.wk-bq>:last-child{margin-bottom:0}
.wk-bq.is-long{font-size:var(--fs-ui);line-height:1.55}
.wk-bq.is-folded{max-height:calc(6 * 1.55em + .2em);overflow:hidden;-webkit-mask-image:linear-gradient(#000 55%,rgba(0,0,0,0));mask-image:linear-gradient(#000 55%,rgba(0,0,0,0))}
.wk-qwrap{margin:0 0 1.2em}
.wk-qwrap .wk-bq{margin:0}
.wk-more{margin:var(--sp-2) 0 0 -6px;color:var(--link)}
.wk-pull{position:relative;margin:1.8em 0;padding:0 0 0 .2em;color:var(--text);font:700 var(--fs-title)/1.45 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em;text-wrap:balance}
.wk-pull p{margin:0 0 .5em}
.wk-pull>:last-child{margin-bottom:0}
.wk-pullq{position:absolute;left:-.62em;top:-.12em;color:var(--faint);font:700 calc(var(--fs-display) * 1.3)/1 var(--font-brand);word-spacing:-.2em;pointer-events:none}
.wk-dinkus{display:block;height:auto;margin:2.4em 0;border:0;color:var(--faint);text-align:center;overflow:visible}
.wk-dinkus::before{content:"···";font:700 var(--fs-head)/1 var(--font-ui);letter-spacing:.9em;padding-left:.9em}
.wk-code{margin:0 0 1.3em;overflow:hidden;border:1px solid var(--line-soft);border-radius:var(--r-lg);background:var(--surface-2)}
.wk-codehead{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-2);min-height:34px;padding:2px 4px 0 var(--sp-4)}
.wk-copy{color:var(--muted)}
.wk-pre{margin:0;padding:var(--sp-1) var(--sp-4) var(--sp-4);overflow:auto;color:var(--text);font:400 var(--fs-ui)/1.55 var(--font-code);white-space:pre;tab-size:2;outline-offset:-2px}
.wk-pre.is-folded{max-height:calc(24 * 1.55em + var(--sp-5));overflow:hidden;-webkit-mask-image:linear-gradient(#000 70%,rgba(0,0,0,0));mask-image:linear-gradient(#000 70%,rgba(0,0,0,0))}
.wk-code>.wk-more{margin:0 var(--sp-3) var(--sp-3)}
.wk-table{margin:0 0 1.4em}
.wk-table:has(>.wk-scroll.is-over.at-r)::after{content:"More columns →";display:block;padding:var(--sp-2) var(--sp-3) 0;color:var(--muted);font:500 var(--fs-small)/1.3 var(--font-ui);text-align:right}
.wk-scroll{overflow-x:auto;border:1px solid var(--line-soft);border-radius:var(--r-lg);background:var(--surface-1);outline-offset:-2px;scrollbar-width:thin;scrollbar-color:var(--line-strong) transparent}
.wk-scroll.is-tall{max-height:70vh;overflow-y:auto}
.wk-scroll .table{margin:0;font-size:var(--fs-ui);line-height:1.5}
.wk-scroll .table th,.wk-scroll .table td{padding:10px var(--sp-4);overflow-wrap:break-word}
.wk-scroll .table th{position:sticky;top:0;z-index:1;padding-top:12px;background:var(--surface-1)}
.wk-scroll .table tbody tr:nth-child(even){background:var(--hover)}
.wk-scroll .table td:first-child{font-weight:600}
.wk-scroll .table .c{text-align:center}
.wk-table.wk-wide .table td{min-width:7em}
.wk-table.wk-wide .table td.is-short{white-space:nowrap}
.wk-scroll.is-over.at-r{-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 40px),rgba(0,0,0,.08));mask-image:linear-gradient(to right,#000 calc(100% - 40px),rgba(0,0,0,.08))}
.wk-scroll.is-over.at-l{-webkit-mask-image:linear-gradient(to left,#000 calc(100% - 40px),rgba(0,0,0,.08));mask-image:linear-gradient(to left,#000 calc(100% - 40px),rgba(0,0,0,.08))}
.wk-scroll.is-over.at-l.at-r{-webkit-mask-image:linear-gradient(to right,rgba(0,0,0,.08),#000 40px,#000 calc(100% - 40px),rgba(0,0,0,.08));mask-image:linear-gradient(to right,rgba(0,0,0,.08),#000 40px,#000 calc(100% - 40px),rgba(0,0,0,.08))}
.wk-table>.wk-more{margin-left:var(--sp-2)}
.wk-prose .wk-logdate{position:sticky;top:var(--top-h);z-index:2;margin:2.2em calc(-1 * var(--sp-3)) .4em;padding:var(--sp-2) var(--sp-3);border:0;border-radius:var(--r-md);background:var(--glass);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);font:700 var(--fs-read)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
.wk-prose>.wk-logdate:first-child{margin-top:0;padding-top:var(--sp-2)}
.wk-prose .wk-log{position:relative;margin:0 0 1.6em;padding:0 0 0 var(--sp-5)}
.wk-log::before{content:"";position:absolute;left:5px;top:1.1em;bottom:1.1em;width:1px;background:var(--line)}
.wk-prose li.wk-logrow{position:relative;display:grid;grid-template-columns:6.5rem minmax(0,1fr);align-items:baseline;gap:var(--sp-3);margin:0;padding:var(--sp-2) 0;font-size:var(--fs-read);line-height:1.6}
.wk-logrow::before{content:"";position:absolute;left:calc(-1 * var(--sp-5) + 2px);top:1.05em;width:7px;height:7px;border-radius:50%;background:var(--line-field);box-shadow:0 0 0 3px var(--bg)}
.wk-logrow>.pill{justify-self:start;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.wk-logt>p{margin:0}
.wk-managed{margin:0 0 1.4em;padding:.1em 0 .1em var(--sp-4);border-left:2px dashed var(--line-strong)}
.wk-managed>:last-child{margin-bottom:0}
.wk-prose .wk-kept{display:flex;align-items:center;gap:6px;margin:0 0 .7em}
.wk-gap{display:inline-flex;min-height:24px;align-items:center;gap:5px;padding:1px 8px;border:1px dashed var(--edt-line);border-radius:var(--r-sm);background:var(--edt-soft);color:var(--edt);font:600 var(--fs-small)/1.45 var(--font-code);vertical-align:baseline;cursor:pointer;transition:border-color var(--t-fast) var(--ease)}
.wk-gap:hover{border-style:solid;border-color:var(--edt)}
.wk-fnref{line-height:0}
.wk-fnbtn{position:relative;min-width:1.5em;padding:.15em .3em;border-radius:var(--r-sm);color:var(--link);font:700 .7em/1 var(--font-ui);vertical-align:super;transition:background var(--t-fast) var(--ease)}
.wk-fnbtn:hover{background:var(--hover)}
.wk-side{display:none}
.wk-sidenum{display:inline-grid;place-items:center;min-width:18px;height:18px;margin-right:6px;padding:0 4px;border-radius:var(--r-pill);background:var(--surface-2);color:var(--link);font:700 var(--fs-micro)/1 var(--font-ui);vertical-align:1px}
.wk-sidebody{display:inline}
.wk-sidebody>p{display:inline;margin:0}
@media (min-width:1360px){.wk-side{position:absolute;left:calc(100% + var(--wk-g2));display:block;width:var(--wk-margin);padding-left:var(--sp-3);border-left:1px solid var(--line-soft);color:var(--muted);font:400 var(--fs-small)/1.55 var(--font-ui)}.wk-endnotes{display:none}}
.wk-prose>.wk-fresh:not(hr),.wk-prose>.wk-seenbar:not(hr){position:relative}
.wk-prose>.wk-fresh:not(hr)::after,.wk-prose>.wk-seenbar:not(hr)::after{content:"";position:absolute;left:calc(-1 * var(--sp-4) - 2px);top:.15em;bottom:.15em;width:3px;border-radius:var(--r-pill);background:var(--live);pointer-events:none}
.wk-prose>.wk-seenbar:not(hr)::after{width:2px;background:var(--info-line)}
@media (min-width:600px){.wk-prose>.wk-list:is(.wk-fresh,.wk-seenbar)::after{left:calc(-1em - var(--sp-2) - 3px)}}
.wk-prose>.wk-fresh.is-new:not(hr)::after{transform-origin:top;animation:wk-bar .6s var(--ease) both}
.wk-prose>.wk-fresh.is-new{--wk-wash:var(--info-soft);animation:wk-wash 2.4s ease-out;border-radius:var(--r-sm)}
@keyframes wk-bar{from{transform:scaleY(0)}}
@keyframes wk-wash{from{background-color:var(--wk-wash)}}
.wk-wash{--wk-wash:var(--accent-soft);animation:wk-wash 1.6s ease-out;border-radius:var(--r-sm)}

.wk-end{margin-top:var(--sp-7);padding-top:var(--sp-5);border-top:1px solid var(--line-soft);font-size:var(--fs-ui);line-height:1.55}
.wk-endsec{margin:0 0 var(--sp-6)}
.wk-endh{margin:0 0 var(--sp-3);color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}
.wk-notes{display:grid;gap:var(--sp-3);margin:0;padding-left:1.4em;list-style:decimal}
.wk-notes li::marker{color:var(--muted);font-weight:600}
.wk-notebody>p{margin:0}
.wk-back{margin:2px 0 0 -6px;color:var(--link);font-size:var(--fs-small)}
.wk-sources li+li{margin-top:var(--sp-1)}
.wk-sources b{font-weight:600}
.wk-sources .wk-a{color:var(--link);text-decoration:underline;text-decoration-color:var(--line-strong);text-underline-offset:3px}
.wk-sources .wk-srcfile{max-width:100%;padding:2px 6px;margin-left:-6px;color:var(--link);font-family:var(--font-code);font-weight:400;font-size:var(--fs-small);overflow-wrap:anywhere;text-align:left}
.wk-sources .wk-file{max-width:100%;overflow-wrap:anywhere;font-size:var(--fs-small)}
.wk-srcnote{color:var(--muted)}
.wk-tags{display:flex;flex-wrap:wrap;gap:6px}
.wk-tag{display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:var(--r-pill);background:var(--surface-2);color:var(--muted);font-size:var(--fs-small)}
.wk-blinks{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(14rem,100%),1fr));gap:var(--sp-2)}
.wk-blink{display:flex;flex-direction:column;gap:2px;height:100%;padding:var(--sp-3) var(--sp-4);border:1px solid var(--line-soft);border-radius:var(--r-md);background:var(--surface-1);transition:border-color var(--t-fast) var(--ease),transform var(--t-base) var(--ease),box-shadow var(--t-base) var(--ease)}
.wk-blink b{color:var(--text);font-weight:600;overflow-wrap:anywhere}
.wk-blink span{display:-webkit-box;overflow:hidden;overflow-wrap:anywhere;color:var(--muted);font-size:var(--fs-small);-webkit-line-clamp:2;-webkit-box-orient:vertical}
@media (hover:hover){.wk-blink:hover{border-color:var(--line);box-shadow:var(--shadow-sm);transform:translateY(-1px)}}
.wk-end .wk-endsec .wk-more{margin-top:var(--sp-2)}
.wk-pn{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--sp-3);margin:0 0 var(--sp-6)}
.wk-pnl,.wk-pnr{display:flex;flex-direction:column;gap:var(--sp-1);padding:var(--sp-3) var(--sp-4);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);transition:border-color var(--t-fast) var(--ease),transform var(--t-base) var(--ease),box-shadow var(--t-base) var(--ease)}
.wk-pnr{align-items:flex-end;text-align:right}
.wk-pn .eyebrow{display:inline-flex;align-items:center;gap:4px}
.wk-pn b{max-width:100%;overflow-wrap:anywhere;color:var(--text);font:700 var(--fs-read)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
@media (hover:hover){.wk-pnl:hover,.wk-pnr:hover{border-color:var(--line-strong);box-shadow:var(--shadow-md);transform:translateY(-2px)}}
.wk-askcard{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-3);padding:var(--sp-4) var(--sp-5);border:1px dashed var(--line-strong);border-radius:var(--r-lg)}
.wk-askcard p{flex:1 1 12rem;margin:0;color:var(--text);font:700 var(--fs-read)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
.wk-askic{display:grid;place-items:center;flex:none;width:36px;height:36px;border-radius:var(--r-md);background:var(--surface-2);color:var(--muted)}

.wk-since{display:flex;align-items:center;gap:var(--sp-3);margin:0 0 var(--sp-5);padding:var(--sp-3) var(--sp-4);border-radius:var(--r-md);background:var(--surface-1);box-shadow:inset 3px 0 0 var(--info-line),inset 0 0 0 1px var(--line-soft);color:var(--muted);font-size:var(--fs-ui)}
.wk-since>svg{color:var(--info)}
.wk-since p{display:flex;flex-wrap:wrap;align-items:center;gap:4px var(--sp-2);margin:0}
.wk-sincebtn{color:var(--text);text-decoration:underline;text-decoration-color:var(--line-strong);text-underline-offset:3px;transition:text-decoration-color var(--t-fast) var(--ease)}
.wk-sincebtn:hover{text-decoration-color:var(--text)}
.wk-sincebtn b{font-weight:600}
.wk-mast{position:relative;margin:0 0 var(--sp-6);padding:var(--sp-7) var(--sp-6) var(--sp-6);overflow:hidden;border:1px solid var(--line-soft);border-radius:var(--r-lg);background-color:var(--bg);background-image:radial-gradient(90% 120% at 8% 0%,var(--wash-a),rgba(0,0,0,0) 60%),radial-gradient(70% 90% at 10% 10%,var(--wash-a),rgba(0,0,0,0) 55%),radial-gradient(80% 100% at 100% 100%,var(--wash-b),rgba(0,0,0,0) 60%),radial-gradient(60% 80% at 92% 95%,var(--wash-b),rgba(0,0,0,0) 55%)}
.wk-mast .eyebrow{margin:0 0 var(--sp-3)}
.wk-mast-t{margin:0;font:700 var(--fs-display)/1.05 var(--font-brand);letter-spacing:-.03em;word-spacing:-.22em;text-wrap:balance;overflow-wrap:anywhere;outline:none}
.wk-mast-dek{max-width:60ch;margin:var(--sp-3) 0 0;color:var(--muted);font:400 var(--fs-title)/1.5 var(--font-ui);text-wrap:pretty;overflow-wrap:anywhere}
.wk-mast-facts{margin:var(--sp-4) 0 0;color:var(--faint);font-size:var(--fs-ui)}
.wk-content.is-arrive .wk-mast{animation:wk-settle .6s var(--ease)}
@keyframes wk-settle{from{opacity:0;transform:scale(1.02)}}
.wk-coverhero{margin:0 0 var(--sp-6)}
.wk-cols{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:var(--sp-6);align-items:start;margin-bottom:var(--sp-6)}
.wk-sech{margin:0;font:700 var(--fs-head)/1.2 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.wk-subh{margin:var(--sp-5) 0 var(--sp-2)}
.wk-subh a{display:inline-flex;align-items:center;gap:2px;color:var(--link)}
.wk-subh a:hover{text-decoration:underline;text-underline-offset:3px}
.wk-subh.is-q{color:var(--tgt)}
.wk-entries{display:grid;grid-template-columns:minmax(0,1fr);gap:2px;margin:var(--sp-3) calc(-1 * var(--sp-4)) 0}
.wk-entry{--i:0;position:relative;padding:var(--sp-3) var(--sp-4);border:1px solid rgba(0,0,0,0);border-radius:var(--r-lg);transition:background var(--t-base) var(--ease),border-color var(--t-base) var(--ease),box-shadow var(--t-base) var(--ease),transform var(--t-base) var(--ease)}
.wk-content.is-arrive .wk-entry{animation:wk-in .5s var(--ease) backwards;animation-delay:calc(var(--i) * 45ms)}
@keyframes wk-in{from{opacity:0;transform:translateY(10px)}}
@media (hover:hover){.wk-entry:hover{border-color:var(--line-soft);background:var(--surface-1);box-shadow:var(--shadow-md);transform:translateY(-2px)}}
.wk-entry-h{display:flex;align-items:baseline;gap:var(--sp-2);margin:0;color:var(--text)}
a.wk-entry-h:hover .wk-entry-t{color:var(--accent-text)}
.wk-entry-t{min-width:0;font:700 var(--fs-title)/1.25 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em;overflow-wrap:anywhere;transition:color var(--t-fast) var(--ease)}
.wk-entry-n{color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui);font-variant-numeric:tabular-nums}
.wk-entry-l{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px var(--sp-2);margin:var(--sp-1) 0 0;color:var(--muted);font-size:var(--fs-ui);line-height:1.6}
.wk-entry-l a{min-width:0;color:var(--link);overflow-wrap:anywhere}
.wk-entry-l a:hover{text-decoration:underline;text-underline-offset:3px}
a.wk-entry-more{color:var(--muted);font-weight:600}
.wk-latecol{display:flex;flex-direction:column;gap:var(--sp-6);min-width:0}
.wk-lately{outline:none;scroll-margin-top:calc(var(--top-h) + 2 * var(--sp-3))}
.wk-happened{display:grid;grid-template-columns:max-content minmax(0,1fr) auto;column-gap:var(--sp-3)}
.wk-happened li{grid-column:1/-1;display:grid;grid-template-columns:subgrid;align-items:baseline;row-gap:var(--sp-2);padding:var(--sp-2) 0;border-top:1px solid var(--line-soft)}
.wk-happened .pill{justify-self:start}
.wk-hap-t{display:-webkit-box;overflow:hidden;overflow-wrap:anywhere;font-size:var(--fs-ui);line-height:1.5;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.wk-hap-d,.wk-changed span{color:var(--faint);font-size:var(--fs-small);white-space:nowrap;font-variant-numeric:tabular-nums}
.wk-changed li{display:flex;align-items:baseline;justify-content:space-between;gap:var(--sp-3);padding:var(--sp-2) 0;border-top:1px solid var(--line-soft);font-size:var(--fs-ui)}
.wk-changed a{min-width:0;color:var(--link);overflow-wrap:anywhere}
.wk-changed a:hover{text-decoration:underline;text-underline-offset:3px}
.wk-creqs>.linkbtn{margin:var(--sp-2) 0 0 -6px}
.wk-creqlist{display:grid;gap:2px}
.wk-creq{display:grid;grid-template-columns:2.25em 7.25em minmax(0,1fr);align-items:center;gap:4px var(--sp-2);width:100%;padding:var(--sp-2);margin-left:calc(-1 * var(--sp-2));border-radius:var(--r-md);font-size:var(--fs-ui);transition:background var(--t-fast) var(--ease)}
.wk-creq:hover{background:var(--hover)}
.wk-creq>.num,.wk-creq>.st{justify-self:start}
.wk-creq-w{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text)}
.wk-creq:has(>.s-question){align-items:start}
.wk-creq:has(>.s-question) .wk-creq-w{white-space:normal;overflow-wrap:anywhere;line-height:1.45}
.wk-creq-p{grid-column:3;color:var(--faint);font-size:var(--fs-small);overflow-wrap:anywhere}
.wk-rule{display:flex;align-items:center;gap:var(--sp-4);margin:var(--sp-7) 0 var(--sp-6)}
.wk-rule::before,.wk-rule::after{content:"";flex:1 1 auto;height:1px;background:var(--line)}

.wk-ohead{margin:0 0 var(--sp-5);padding-bottom:var(--sp-4);border-bottom:1px solid var(--line-soft)}
.wk-ohead .eyebrow{margin:0 0 var(--sp-3)}
.wk-ohead .eyebrow a:hover{color:var(--text)}
.wk-otools{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-3);margin-top:var(--sp-4)}
.wk-ocount{margin:0 auto 0 0;color:var(--muted);font-size:var(--fs-ui)}
.wk-otools .seg-btn{height:var(--h-sm)}
.wk-osubs{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(14rem,100%),1fr));gap:var(--sp-2);margin:0 0 var(--sp-5)}
.wk-osubs .wk-entry{padding:0}
.wk-osub{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;column-gap:var(--sp-3);padding:var(--sp-3) var(--sp-4);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1)}
.wk-osub svg{grid-row:span 2;color:var(--muted)}
.wk-osub b{min-width:0;overflow-wrap:anywhere;color:var(--text);font:700 var(--fs-read)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
.wk-osub span{color:var(--muted);font-size:var(--fs-small)}
.wk-oentries{display:grid;grid-template-columns:minmax(0,1fr);gap:2px;margin:0 calc(-1 * var(--sp-4))}
.wk-oe-t{color:var(--text);font:700 var(--fs-title)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em;overflow-wrap:anywhere}
.wk-oe-t::after{content:"";position:absolute;inset:0;border-radius:var(--r-lg)}
.wk-oentry:hover .wk-oe-t{color:var(--accent-text)}
.wk-oentry.is-old .wk-oe-t{color:var(--faint)}
.wk-oe-d{display:-webkit-box;margin:var(--sp-1) 0 0;overflow:hidden;overflow-wrap:anywhere;color:var(--muted);font-size:var(--fs-ui);line-height:1.5;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.wk-oe-m{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);margin:var(--sp-2) 0 0;color:var(--faint);font-size:var(--fs-small)}
.wk-omedia{display:inline-flex;align-items:center;gap:4px}
.wk-oe-m .num{position:relative;z-index:1;min-width:18px;height:18px;border-radius:var(--r-pill);background:var(--surface-2);box-shadow:none;color:var(--muted);font-size:var(--fs-micro)}
.wk-month{margin:0 0 var(--sp-5)}
.wk-monthh{position:sticky;top:var(--top-h);z-index:2;margin:0 calc(-1 * var(--sp-4)) var(--sp-2);padding:var(--sp-2) var(--sp-4);border-radius:var(--r-md);background:var(--glass);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}
.wk-wallbox{margin:0}

.wk-missing-page .wk-crumb{margin-bottom:var(--sp-3)}
.wk-notyet{display:inline-flex;align-items:center;gap:6px;margin:var(--sp-4) 0 0;padding:3px 10px;border:1px dashed var(--edt-line);border-radius:var(--r-pill);color:var(--edt);font:600 var(--fs-small)/1.3 var(--font-ui)}
.wk-linkedfrom{margin-top:var(--sp-6)}
.wk-linkedfrom .eyebrow{margin:0 0 var(--sp-3)}
.wk-actions{display:flex;flex-wrap:wrap;gap:var(--sp-3);margin-top:var(--sp-6)}
.wk-closing{padding:var(--sp-6) 0}
.wk.is-empty :is(.wk-nav,.wk-searchslot,.wk-tonly,.wk-onpage,.wk-thumb[data-fk="thumb-contents"],.wk-thumb[data-fk="thumb-search"]){display:none}
.wk.is-empty .wk-layout{grid-template-columns:minmax(0,40rem);align-content:center;padding-left:var(--wk-pad)}
.wk.is-empty .wk-col{grid-column:1}
.wk.is-empty .wk-thumbbar{grid-template-columns:repeat(2,minmax(0,1fr))}
.wk-closing h1{outline:none}
.wk-err{max-width:68ch;font-size:var(--fs-ui)}
.wk-err .notice-title{display:block;outline:none;font-size:var(--fs-read)}
.wk-err .wk-errfix{margin-top:var(--sp-3)}
.wk-large{margin:0;font-size:var(--fs-ui);line-height:1.55}
.wk-large .wk-lgwhat{margin:0;color:var(--text);font:600 var(--fs-read)/1.5 var(--font-ui);text-wrap:pretty}
.wk-large .wk-lghow{margin:var(--sp-3) 0 0;color:var(--muted)}
.wk-lgfile{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);margin-top:var(--sp-2)}
.wk-lgpath{flex:0 1 auto;min-width:0;padding:3px 8px;font-size:var(--fs-small);line-height:1.5;-webkit-user-select:all;user-select:all}
.wk-lgact{margin-top:var(--sp-4)}
.wk-mk-large{color:var(--edt)}
.wk-empty{display:flex;flex-direction:column;align-items:center;gap:var(--sp-3);padding:var(--sp-7) var(--sp-4);border:1px dashed var(--line-strong);border-radius:var(--r-lg);color:var(--muted);font-size:var(--fs-read);text-align:center}
.wk-empty>svg{color:var(--faint)}
.wk-empty p{margin:0}
.wk-skel{display:flex;flex-direction:column;gap:var(--sp-3);max-width:68ch}
.wk-skel i{display:block;height:12px;border-radius:var(--r-sm);background:linear-gradient(90deg,var(--surface-2) 30%,var(--surface-3) 50%,var(--surface-2) 70%) 0 0/300% 100%;animation:wk-shimmer 2.4s ease-in-out infinite}
.wk-skel .s-eye{width:6rem;height:10px}
.wk-skel .s-title{width:62%;height:40px;margin:var(--sp-1) 0 var(--sp-2)}
.wk-skel .s-dek{width:88%;height:16px}
.wk-skel .s-line:first-of-type{margin-top:var(--sp-5)}
.wk-skel .s-short{width:55%}
.wk-navskel{padding:var(--sp-3) var(--sp-3) 0}
.wk-navskel i{height:10px}
.wk-navskel i:nth-child(3n){width:70%}
@keyframes wk-shimmer{from{background-position:100% 0}to{background-position:0 0}}

.wk-pops{display:contents}
.wk-peek,.wk-pop{position:fixed;z-index:45;width:320px;max-width:calc(100vw - 24px);padding:var(--sp-3) var(--sp-4);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--glass);-webkit-backdrop-filter:blur(14px) saturate(1.2);backdrop-filter:blur(14px) saturate(1.2);box-shadow:var(--shadow-lg);color:var(--text);font-size:var(--fs-ui);line-height:1.5;animation:wk-fade var(--t-fast) var(--ease)}
.wk-peek .eyebrow,.wk-pop>.eyebrow{margin:0 0 var(--sp-1)}
.wk-peek-t{display:block;overflow-wrap:anywhere;font:700 var(--fs-read)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
.wk-peek-d{display:-webkit-box;overflow-wrap:anywhere;margin:var(--sp-1) 0 0;overflow:hidden;color:var(--muted);-webkit-line-clamp:3;-webkit-box-orient:vertical}
.wk-peek-m{margin:var(--sp-2) 0 0;color:var(--faint);font-size:var(--fs-small)}
.wk-peek-miss{display:flex;align-items:center;gap:6px;margin:var(--sp-2) 0 0;color:var(--edt)}
.wk-peek-big{margin:var(--sp-2) 0 0;color:var(--edt)}
.wk-pop{z-index:29;max-height:min(60vh,480px);overflow:auto;outline:none}
.wk-pop .wk-notebody>p{margin:0}
.wk-pop .wk-nrows{margin:0 calc(-1 * var(--sp-2))}
.wk-results{--i:0;position:fixed;z-index:45;max-height:60vh;overflow:auto;padding:var(--sp-2);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-lg);font-size:var(--fs-ui);overscroll-behavior:contain}
.wk-results.is-sheet{position:static;max-height:none;margin-top:var(--sp-3);padding:0;border:0;background:none;box-shadow:none}
.wk-rgroup{padding:var(--sp-3) var(--sp-2) var(--sp-1);color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}
.wk-results>:first-child>.wk-rgroup{padding-top:var(--sp-1)}
.wk-rnote{padding:var(--sp-2);color:var(--muted)}
.wk-ropt{--i:0;display:flex;align-items:flex-start;gap:var(--sp-3);padding:var(--sp-2);border-radius:var(--r-md);cursor:pointer;animation:wk-rin .22s var(--ease) backwards;animation-delay:calc(var(--i) * 20ms)}
@keyframes wk-rin{from{opacity:0;transform:translateY(4px)}}
.wk-ropt[aria-selected="true"]{background:var(--accent-soft)}
.wk-ricon{display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:var(--r-md);background:var(--surface-2);color:var(--muted)}
.wk-ricon.is-ask{background:var(--accent);color:var(--accent-ink)}
.wk-rmain{display:flex;flex-direction:column;gap:2px;min-width:0}
.wk-rmain b{color:var(--text);font-weight:600;overflow-wrap:anywhere}
.wk-rdir{color:var(--muted);font-size:var(--fs-small)}
.wk-rsub,.wk-rsnip{display:-webkit-box;overflow:hidden;color:var(--muted);font-size:var(--fs-small);line-height:1.45;-webkit-line-clamp:2;-webkit-box-orient:vertical}
mark.wk-hit{padding:0 1px;border-radius:var(--r-sm);background:var(--accent-soft);color:var(--text)}
::highlight(wk-hit){background-color:var(--accent-soft);color:var(--text)}

.wk-sheets{display:contents}
.wk-sheets .sheet-head{align-items:center}
.sheet.wk-ssheet{width:min(560px,calc(100vw - 32px));height:auto;max-height:min(72dvh,640px);margin:calc(var(--top-h) + var(--sp-3)) auto auto;border:1px solid var(--line-strong);border-radius:var(--r-lg)}
.wk-sstop{display:flex;align-items:center;gap:var(--sp-2);flex:none;padding:var(--sp-3) var(--sp-3) 0}
.wk-sstop .wk-search{flex:1 1 auto}
.wk-sscancel{flex:none;min-height:var(--h-touch)}
.wk-ssbody{padding:0 var(--sp-3) var(--sp-3)}
.wk-ssheet .wk-sinput{height:var(--h-touch);border-color:var(--line-field);background:var(--surface-2);color:var(--text);font-size:var(--fs-long)}
.wk-ssheet .wk-sinput::placeholder{color:var(--muted)}
.wk-ssheet .wk-sic{color:var(--muted)}
.sheet.wk-csheet{width:min(360px,calc(100vw - 48px));height:100dvh;max-height:100dvh;margin:0 auto 0 0;border-width:0 1px 0 0;border-radius:0}
.sheet.wk-csheet[open]{animation:wk-slide var(--t-base) var(--ease)}
@keyframes wk-slide{from{opacity:0;transform:translateX(-24px)}}
.wk-cbody{padding:var(--sp-2) var(--sp-3) var(--sp-6)}
.wk-con{margin:var(--sp-2) 0 var(--sp-3);padding:0 0 var(--sp-3) var(--sp-3);border-bottom:1px solid var(--line-soft)}
.wk-con .eyebrow{margin:0 0 var(--sp-1)}
.wk-csheet .wk-nav{display:flex;position:static;height:auto;margin:0;border:0;background:none;font-size:var(--fs-ui)}
.wk-csheet .wk-navscroll{overflow:visible;padding-right:0}
.wk-csheet .wk-foldbtn,.wk-csheet .wk-navfoot{display:none}
.wk-csheet .wk-navrow,.wk-csheet .wk-ngh{min-height:var(--h-touch);align-items:center}
.wk-csheet .wk-nav:has(.wk-con) .wk-navrow+.wk-outline{display:none}
.wk-ksheet .sheet-body{padding-top:var(--sp-2)}
.wk-switch{display:flex;align-items:center;gap:var(--sp-4);width:100%;min-height:60px;margin:0 0 var(--sp-2);padding:var(--sp-3) 0;border-bottom:1px solid var(--line-soft);text-align:left}
.wk-switch-t{display:flex;flex-direction:column;gap:2px;flex:1 1 auto;min-width:0}
.wk-switch-t b{color:var(--text);font-size:var(--fs-read);font-weight:600}
.wk-switch-t span{color:var(--muted);font-size:var(--fs-small)}
.wk-switch i{position:relative;flex:none;width:46px;height:28px;border-radius:var(--r-pill);background:var(--surface-3);transition:background var(--t-base) var(--ease)}
.wk-switch i::after{content:"";position:absolute;left:3px;top:3px;width:22px;height:22px;border-radius:50%;background:#fff;box-shadow:var(--shadow-sm);transition:transform .3s var(--ease-pop)}
.wk-switch[aria-checked="true"] i{background:var(--accent)}
.wk-switch[aria-checked="true"] i::after{transform:translateX(18px)}

.wk-bottom{position:fixed;left:0;right:0;bottom:0;z-index:15;display:flex;flex-direction:column}
.wk-thumbbar{display:none}
.wk-thumb{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-height:var(--h-touch);padding:6px 0;border-radius:var(--r-md);color:var(--muted);font:600 var(--fs-micro)/1.1 var(--font-ui);transition:color var(--t-fast) var(--ease),background var(--t-fast) var(--ease)}
.wk-thumb:hover,.wk-thumb:active{background:var(--hover);color:var(--text)}
.wk-thumb .num{position:absolute;top:2px;left:calc(50% + 6px)}
.wk-thumb.has-q .num{background:var(--tgt-soft);color:var(--tgt);animation:wk-ping 1.4s var(--ease) 3}
.wk-thumb.has-q{color:var(--tgt)}
.wk .toasts{position:fixed;top:auto;bottom:calc(var(--wk-bottom) + var(--sp-4))}
.wk .toasts:is(:hover,:focus-within) .toast-prog{animation-play-state:paused}
.wk:has(.toasts .toast) .wk-jumpbox{bottom:calc(var(--wk-bottom) + var(--sp-5) + var(--h-touch) + var(--sp-4))}

@media (min-width:600px) and (max-width:1099px){
.wk-searchslot{display:none}
.wk-bar-in{max-width:none}
.wk-tonly,.wk-onpage{display:inline-flex}
.wk-onpage>span{display:none}
}
@media (max-width:900px){.wk-cols{grid-template-columns:minmax(0,1fr)}}
@media (max-width:599px){
.wk-bar-in{gap:var(--sp-2)}
.wk-where,.wk-searchslot,.wk-tonly,.wk-onpage,.wk-reqbtn,.wk-help,.wk-bar-in>.grow{display:none}
.wk-id{flex:1 1 auto;max-width:none}
.wk-gt{font-size:var(--fs-read)}
.wk-home{margin-left:auto}
.wk-thumbbar{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--sp-1);padding:var(--sp-1) var(--sp-2) max(var(--sp-1),env(safe-area-inset-bottom));border-top:1px solid var(--line);background:var(--glass);-webkit-backdrop-filter:blur(14px) saturate(1.2);backdrop-filter:blur(14px) saturate(1.2)}
.wk-layout{padding-top:var(--sp-5)}
.wk-eyerow{display:contents}
.wk-head{display:flex;flex-direction:column}
.wk-head .wk-crumb{order:1;margin-bottom:var(--sp-2)}
.wk-head .wk-title{order:2}
.wk-head .wk-dek{order:3}
.wk-head .wk-byline{order:4}
.wk-head .wk-askbtn{order:5;align-self:flex-start;margin-top:var(--sp-4)}
.wk-head .wk-band{order:6}
.wk-dek,.wk-mast-dek{font-size:var(--fs-read)}
.wk-prose>ul,.wk-prose>ol{padding-left:1.2em}
.wk-prose>ul.wk-tasks{margin-left:0}
.wk-prose .wk-h:has(>.wk-meter){flex-wrap:wrap;align-items:center}
.wk-h:has(>.wk-meter)>.wk-ht{flex-basis:100%}
.wk-h>.wk-meter{margin:.4em auto 0 0}
.wk-prose .wk-h:has(>.wk-meter)>:not(.wk-ht,.wk-meter){order:3;margin-top:.4em}
.wk-pull{padding-left:var(--sp-5)}
.wk-pullq{left:calc(-1 * var(--sp-1))}
.wk-prose li.wk-logrow{grid-template-columns:minmax(0,1fr);gap:var(--sp-1)}
.wk-mast{padding:var(--sp-6) var(--sp-4) var(--sp-5)}
.wk-entries,.wk-oentries{margin-left:calc(-1 * var(--sp-3));margin-right:calc(-1 * var(--sp-3))}
.wk-entry{padding:var(--sp-3)}
.wk-pn{grid-template-columns:minmax(0,1fr)}
.wk-pnr{align-items:flex-start;text-align:left}
.wk-table.wk-wide .wk-scroll{border-left:0;border-right:0;border-radius:0}
.wk-scroll.is-over.at-r{-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 72px),rgba(0,0,0,.08));mask-image:linear-gradient(to right,#000 calc(100% - 72px),rgba(0,0,0,.08))}
.wk-scroll.is-over.at-l{-webkit-mask-image:linear-gradient(to left,#000 calc(100% - 72px),rgba(0,0,0,.08));mask-image:linear-gradient(to left,#000 calc(100% - 72px),rgba(0,0,0,.08))}
.wk-scroll.is-over.at-l.at-r{-webkit-mask-image:linear-gradient(to right,rgba(0,0,0,.08),#000 72px,#000 calc(100% - 72px),rgba(0,0,0,.08));mask-image:linear-gradient(to right,rgba(0,0,0,.08),#000 72px,#000 calc(100% - 72px),rgba(0,0,0,.08))}
.sheet.wk-ssheet,.sheet.wk-csheet{width:100vw;height:100dvh;max-height:100dvh;margin:0;border:0;border-radius:0}
.wk-happened{grid-template-columns:max-content minmax(0,1fr)}
.wk-hap-d{grid-column:2}
}
@media (max-width:560px){
.wk-scroll .table.stack{display:block;padding:var(--sp-3) var(--sp-4);container-type:inline-size;--wk-lab:min(124px,40cqi)}
.wk-scroll .table.stack td{padding-top:3px;padding-bottom:3px;padding-right:0}
.wk-scroll .table.stack td:not([data-label]){padding-left:0}
.wk-scroll .table.stack td[data-label]{display:flow-root;padding-left:calc(var(--wk-lab) + var(--sp-3))}
.wk-scroll .table.stack td[data-label]::before{position:static;float:left;width:var(--wk-lab);margin:3px 0 0 calc(-1 * (var(--wk-lab) + var(--sp-3)));line-height:1.3;white-space:normal;overflow-wrap:anywhere}
.wk-scroll .table.stack tbody tr:nth-child(even){background:none}
.wk-scroll .table.stack th{position:static}
}
@media (pointer:coarse){.wk-help{display:none}.wk-home,.wk-reqbtn,.wk-barbtn,.wk-id{min-height:var(--h-touch)}.wk .wk-otools .seg-btn{height:var(--h-touch)}:is(a.wk-crumb,.wk-ohead .eyebrow a,.wk-subh a){position:relative}:is(a.wk-crumb,.wk-ohead .eyebrow a,.wk-subh a)::after{content:"";position:absolute;inset:calc(-1 * var(--sp-4)) calc(-1 * var(--sp-2))}.wk-bariconbtn{min-width:var(--h-touch)}.wk-navrow,.wk-outline a{min-height:var(--h-touch);align-items:center}.wk .wk-find{height:var(--h-touch)}
.wk .wk-howbtn{height:var(--h-touch)}
.wk-entry-h,.wk-entry-l a,.wk .wk-more,.wk .wk-navmore,.wk .wk-palbtn,.wk .wk-back,.wk-creqs>.linkbtn,.wk-nomatch .linkbtn,.wk-sincebtn{display:inline-flex;align-items:center;min-height:var(--h-touch)}
.wk-entry-l{row-gap:0}
.wk-fnbtn::after{content:"";position:absolute;left:50%;top:50%;width:max(100%,var(--h-touch));height:max(100%,var(--h-touch));transform:translate(-50%,-50%)}
.wk-sources .wk-srcfile{display:inline-flex;align-items:center;gap:4px;min-height:var(--h-touch)}
}
@media (hover:none),(pointer:coarse){.wk .wk-askbtn .kbd,.wk .wk-search .kbd{display:none}}
@media (any-hover:hover),(any-pointer:fine){.wk .wk-askbtn .kbd,.wk .wk-search .kbd{display:inline-flex}}
@media (min-width:600px) and (any-hover:hover),(min-width:600px) and (any-pointer:fine){.wk .wk-help{display:inline-flex}}
</style>`;
