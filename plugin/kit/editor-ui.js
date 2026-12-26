// The in-game half of the editor: menus drawn over the game (panels placed in the game, and the automatic tweak menu
// for loose in-game items), an optional launcher, and input focus (inputTaken). Copied into games, and part of a
// production build only when the game ships editor UI (index.js), so its names stay neutral and it has no side
// effects at import.
//
// It reads the editor core directly (describe, setKnob, readouts, act, renderControl): one source of truth for the
// window and the game. Drawn into a shadow root over the page, so the game's CSS cannot break it.

import * as GZ from './editor-gizmo.js';

// ui-kit:theme (kept equal to the CLI's dark tokens by test/ui-kit.test.mts)
const DEFAULT_THEME = { accent: '#6d28d9', accentText: '#ffffff', bg: 'rgba(13,10,24,.94)', fg: '#ece8f5', muted: '#a89fc7', danger: '#ffb4c8', font: 'ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif', radius: 8, scale: 1 };
// ui-kit:icons
const ICONS = { pointer: ['M5 3l10.5 6.2-4.6 1.2-2.2 4.6z'], move: ['M10 2.5v15', 'M2.5 10h15', 'M7.5 5L10 2.5 12.5 5', 'M7.5 15l2.5 2.5 2.5-2.5', 'M5 7.5L2.5 10 5 12.5', 'M15 7.5l2.5 2.5-2.5 2.5'], rotate: ['M15.6 7.2A6.2 6.2 0 1 0 16.2 10', 'M16.2 3.8v3.6h-3.6'], resize: ['M3.5 16.5l13-13', 'M10.5 3.5h6v6', 'M9.5 16.5h-6v-6'], grip: { fill: ['M7.4 4.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z', 'M12.6 4.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z', 'M7.4 8.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z', 'M12.6 8.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z', 'M7.4 13a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z', 'M12.6 13a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z'] }, plus: ['M10 4.5v11', 'M4.5 10h11'], undo: ['M7.5 4.5L4 8l3.5 3.5', 'M4.5 8H12a4 4 0 0 1 0 8h-2'], redo: ['M12.5 4.5L16 8l-3.5 3.5', 'M15.5 8H8a4 4 0 0 0 0 8h2'], x: ['M5.5 5.5l9 9', 'M14.5 5.5l-9 9'], right: ['M8 4.5l5.5 5.5L8 15.5'], search: ['M8.8 3.5a5.3 5.3 0 1 0 0 10.6 5.3 5.3 0 0 0 0-10.6z', 'M12.7 12.7l3.8 3.8'], bolt: ['M11.2 2.5L4.8 11.2h4.7l-1 6.3 6.7-8.9h-4.8z'], alert: ['M10 3.2l7.3 13H2.7z', 'M10 8.4v3.6', 'M10 14.2v.1'], frames: ['M3 7h10v8.5H3z', 'M6.5 4.5H17V13'], copy: ['M7 7h9.5v9.5H7z', 'M13 7V3.5H3.5V13H7'], trash: ['M4 6h12', 'M8 6V4.5h4V6', 'M5.5 6l.8 9.5h7.4l.8-9.5'] };
/**
 * What goes with the default accent and font, from the same dark tokens: the focus ring, the lighter edge that carries
 * the accent fill on a dark ground, the glow of the main button under the pointer, the outline of the selected thing,
 * the face of a menu's title, and the face of values and key hints. A game's own accent or font replaces the first
 * five (applyTheme, editFrame). The title face is named, not carried: this file is copied into games, so it embeds no
 * font, and a title shows in that face where the machine has it and in the next mono of the list where it has not.
 */
const LOOK = { focus: '#38bdf8', edge: 'rgba(167,139,250,.6)', glow: '0 0 12px rgba(56,189,248,.35)', line: '#a78bfa', title: '"Courier Prime","Cascadia Code",Consolas,"Courier New",monospace', mono: '"Cascadia Mono","Cascadia Code",Consolas,ui-monospace,monospace' };
const SVG_NS = 'http://www.w3.org/2000/svg';
const PAD_NAMES = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, select: 8, back: 8, start: 9, up: 12, down: 13, left: 14, right: 15 };
/** A held d-pad direction repeats after this many frames held, then every this many (frames, not wall time: a slow frame never adds a repeat). */
const REPEAT_FRAMES = [24, 6];
/** A global hook games read to skip their own input (the starters' input module asks it; the kit need not be imported). */
export const INPUT_TAKEN_HOOK = Symbol.for('game-editor.input-taken');

// The overlay has one look, a dark one, on purpose: it is drawn over a game, never on a page, so it does not follow
// the browser's light or dark setting. The colours written here are the same dark tokens as DEFAULT_THEME; what a
// game's theme can change comes in as --ui-* properties, and a game with its own background or accent gets neutral
// inner steps in place of the violet ones (applyTheme).
const CSS = `
:host{all:initial}
.layer,.elayer{position:fixed;inset:0;pointer-events:none;color-scheme:dark;--fs-micro:calc(11px * var(--ui-scale));--fs-small:calc(12px * var(--ui-scale));--fs-ui:calc(13px * var(--ui-scale));--fs-read:calc(15px * var(--ui-scale));--r-md:calc(var(--ui-radius) * .625);--r-sm:calc(var(--ui-radius) * .375);--fill:rgba(167,139,250,.1);--fill-2:rgba(167,139,250,.18);--edge:rgba(167,139,250,.36);--rule:#2d2548;--field:#766c99;--sel:#a78bfa;--on:rgba(109,40,217,.25);--pop:0 16px 48px rgba(10,5,25,.65),0 0 0 1px var(--edge);font:400 var(--fs-ui)/1.4 var(--ui-font);color:var(--ui-fg);-webkit-font-smoothing:antialiased}
button,input,select,textarea{font:inherit;color:inherit}
button{background:none;border:0;padding:0;cursor:pointer}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,.f{outline:2px solid var(--ui-focus);outline-offset:-2px}
.ic{flex:none;display:block;width:calc(16px * var(--ui-scale));height:calc(16px * var(--ui-scale))}
.scrim{position:absolute;inset:0;background:rgba(10,5,25,.4);pointer-events:auto}
.menu{position:absolute;pointer-events:auto;display:flex;flex-direction:column;width:min(340px,calc(100vw - 24px));max-height:min(74vh,640px,calc(100vh - 24px - var(--safe-top) - var(--safe-bottom)));background:var(--ui-bg);border-radius:var(--ui-radius);box-shadow:var(--pop);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);overflow:hidden;animation:pop .14s ease-out}
@keyframes pop{from{opacity:0;transform:var(--from,translateY(-4px))}}
.at-top-right{top:calc(12px + var(--safe-top));right:12px}.at-top-left{top:calc(12px + var(--safe-top));left:12px}.at-bottom-left{bottom:calc(12px + var(--safe-bottom));left:12px}.at-bottom-right{bottom:calc(12px + var(--safe-bottom));right:12px}
.at-center{left:50%;top:50%;transform:translate(-50%,-50%);--from:translate(-50%,-48%);width:min(420px,calc(100vw - 32px))}
.at-left{top:0;bottom:0;left:0;max-height:none;border-radius:0 var(--ui-radius) var(--ui-radius) 0}
.at-right{top:0;bottom:0;right:0;max-height:none;border-radius:var(--ui-radius) 0 0 var(--ui-radius)}
.at-pointer{width:min(300px,calc(100vw - 24px))}
.head{display:flex;align-items:center;gap:4px;padding:12px 20px 6px}
.title{flex:1;min-width:0;font:700 var(--fs-read)/1.3 var(--ui-title);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mv{display:grid;place-items:center;flex:none;width:20px;height:28px;color:var(--ui-muted)}
.x{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:var(--r-md);background:var(--fill);color:var(--ui-muted)}
.x .ic{width:calc(18px * var(--ui-scale));height:calc(18px * var(--ui-scale))}
.x:hover{background:var(--fill-2);color:var(--ui-fg)}
.chips{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:0 20px 8px}
.chips .sec{margin:0 2px 0 0}
.chip{display:inline-flex;align-items:center;gap:2px;height:24px;padding:0 6px 0 10px;border-radius:99px;border:1px solid var(--edge);background:var(--fill);color:var(--ui-muted);font-size:var(--fs-small);font-weight:600}
.chip .ic{width:calc(13px * var(--ui-scale));height:calc(13px * var(--ui-scale))}
.chip:hover,.chip.f{background:var(--fill-2);color:var(--ui-fg)}
.body{overflow:auto;padding:2px 12px 12px;overscroll-behavior:contain}
.find{position:relative;margin:2px 8px 6px}
.find>.ic{position:absolute;left:9px;top:50%;transform:translateY(-50%);color:var(--ui-muted);pointer-events:none}
.search{display:block;box-sizing:border-box;width:100%;height:32px;margin:0;padding:0 32px;border-radius:var(--r-md);border:1px solid var(--field);background:var(--fill);-webkit-appearance:none;appearance:none}
.search::placeholder{color:var(--ui-muted)}
.search::-webkit-search-cancel-button{-webkit-appearance:none;display:none}
.clr{position:absolute;right:3px;top:3px;display:grid;place-items:center;width:26px;height:26px;border-radius:var(--r-sm);color:var(--ui-muted)}
.clr:hover{background:var(--fill-2);color:var(--ui-fg)}
.sec{margin:12px 8px 4px;font:600 var(--fs-small)/1.2 var(--ui-font);letter-spacing:.08em;text-transform:uppercase;color:var(--ui-muted)}
.body>.sec:first-child{margin-top:6px}
.find+.sec{margin-top:10px}
.sub{margin:8px 8px 2px;font-size:var(--fs-small);font-weight:600;color:var(--ui-muted)}
.row{display:grid;grid-template-columns:minmax(0,1fr) 118px 72px;align-items:center;gap:8px;min-height:34px;padding:2px 8px;border-radius:var(--r-md)}
.at-pointer .row{grid-template-columns:minmax(84px,1fr) 92px 64px}
.row.free,.at-pointer .row.free{grid-template-columns:minmax(64px,1fr) auto auto}
.row>.col:only-child,.row>.lab:only-child{grid-column:1 / -1}
.ctl{grid-column:2 / 4;justify-self:end;display:flex;align-items:center;justify-content:flex-end;gap:6px;min-width:0}
.lab{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.name{display:flex;align-items:center;gap:4px;min-width:0}
.rst{position:relative;display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:var(--r-sm);background:var(--fill-2);color:var(--ui-fg)}
.rst:hover{box-shadow:inset 0 0 0 1px var(--field)}
.rst .ic{width:calc(13px * var(--ui-scale));height:calc(13px * var(--ui-scale))}
.val{display:flex;justify-content:flex-end;align-items:baseline;gap:4px;min-width:0;font:350 var(--fs-small)/1.4 var(--ui-mono);font-variant-numeric:tabular-nums;white-space:nowrap}
.val.wide{grid-column:2 / 4}
.val .n{min-width:0;overflow:hidden;text-overflow:ellipsis}
.unit{flex:none;color:var(--ui-muted);font:350 var(--fs-small)/1.4 var(--ui-mono)}
input[type=range]{-webkit-appearance:none;appearance:none;width:100%;min-width:0;height:28px;margin:0;background:none;cursor:pointer;--at:calc(7px + (100% - 14px) * var(--pf,0));accent-color:var(--ui-range)}
input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:99px;background:linear-gradient(to right,var(--ui-range) var(--at),var(--field) var(--at))}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:14px;height:14px;margin-top:-5px;border:0;border-radius:50%;background:var(--ui-range)}
input[type=range]::-moz-range-track{height:4px;border-radius:99px;background:var(--field)}
input[type=range]::-moz-range-progress{height:4px;border-radius:99px;background:var(--ui-range)}
input[type=range]::-moz-range-thumb{width:14px;height:14px;border:0;border-radius:50%;background:var(--ui-range)}
input.num,input.txt{box-sizing:border-box;width:72px;height:28px;padding:0 8px;border-radius:var(--r-sm);border:1px solid var(--field);background:var(--fill);font:400 var(--fs-small)/1 var(--ui-mono);text-align:right}
input.txt{width:160px;text-align:left}
input.sm{width:60px}
input.num:focus,input.txt:focus,.search:focus,textarea:focus,select:focus{border-color:var(--sel)}
input[type=color]{box-sizing:border-box;width:32px;height:26px;padding:0;border:1px solid var(--field);border-radius:var(--r-sm);background:none;cursor:pointer}
select{box-sizing:border-box;height:28px;max-width:170px;padding:0 6px;border-radius:var(--r-sm);border:1px solid var(--field);background:var(--fill)}
.sw{position:relative;flex:none;width:40px;height:24px;border-radius:99px;background:var(--field);transition:background .12s}
.sw::after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:var(--ui-fg);transition:transform .12s}
.sw[aria-checked="true"]{background:var(--ui-accent);box-shadow:inset 0 0 0 1px var(--ui-edge)}
.sw[aria-checked="true"]::after{transform:translateX(16px);background:var(--ui-accent-text)}
.seg{display:inline-flex;flex:none;gap:2px;padding:2px;border-radius:var(--r-md);background:var(--fill)}
.seg button{min-width:30px;height:24px;padding:0 9px;border-radius:var(--r-sm);color:var(--ui-muted);font-weight:600}
.seg button:hover{color:var(--ui-fg)}
.seg button[aria-pressed="true"]{background:var(--on);color:var(--ui-fg);box-shadow:inset 0 0 0 1px var(--sel)}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:30px;padding:0 12px;border-radius:var(--r-md);border:1px solid var(--edge);background:var(--fill);font-weight:600}
.btn:not([disabled]):hover{background:var(--fill-2);border-color:var(--field)}
.btn.primary{background:var(--ui-accent);border-color:transparent;color:var(--ui-accent-text);box-shadow:inset 0 0 0 1px var(--ui-edge)}
.btn.primary:not([disabled]):hover{background:var(--ui-accent);border-color:transparent;filter:brightness(1.12);box-shadow:inset 0 0 0 1px var(--ui-edge),var(--ui-glow)}
.btn.danger{background:rgba(240,82,127,.13);border-color:rgba(240,82,127,.42);color:var(--ui-danger)}
.btn.danger:not([disabled]):hover{background:rgba(240,82,127,.13);border-color:var(--ui-danger)}
.btn[disabled]{opacity:.45;cursor:default}
.btns{display:flex;flex-wrap:wrap;gap:6px;padding:4px 8px}
.grow{flex:1}
.inactive{opacity:.5}
.inactive .lab::after{content:" · not here now";font-size:var(--fs-small)}
.t{margin:4px 8px;color:var(--ui-muted)}
.sep{height:1px;margin:8px;background:var(--rule)}
.grp>.gh{display:flex;align-items:center;gap:4px;width:100%;min-height:28px;margin-top:6px;padding:0 6px;border-radius:var(--r-md);font:600 var(--fs-small)/1.2 var(--ui-font);letter-spacing:.08em;text-transform:uppercase;color:var(--ui-muted);text-align:left}
.grp>.gh:hover{color:var(--ui-fg)}
.grp>.gh .ic{width:calc(13px * var(--ui-scale));height:calc(13px * var(--ui-scale));transition:transform .12s}
.grp[data-open="true"]>.gh .ic{transform:rotate(90deg)}
.grp .grp>.gh{margin-top:2px;font-size:var(--fs-small);letter-spacing:0;text-transform:none}
.grp[data-open="false"]>.gb{display:none}
.tabs{display:flex;gap:2px;margin:4px 8px;padding:2px;border-radius:var(--r-md);background:var(--fill)}
.tabs button{flex:1;height:26px;border-radius:var(--r-sm);color:var(--ui-muted);font-weight:600}
.tabs button[aria-pressed="true"]{background:var(--on);color:var(--ui-fg);box-shadow:inset 0 0 0 1px var(--sel)}
textarea{box-sizing:border-box;width:100%;min-height:64px;margin-top:4px;padding:6px 8px;border:1px solid var(--field);border-radius:var(--r-sm);background:var(--fill);font:400 var(--fs-small)/1.4 var(--ui-mono);resize:vertical}
.col{display:flex;flex-direction:column;align-items:stretch;min-width:0}
.prev{color:var(--ui-muted);font:400 var(--fs-small)/1.4 var(--ui-mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.foot{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:10px 20px;border-top:1px solid var(--rule)}
.note{flex:1 1 0;min-width:0;color:var(--ui-muted);font-size:var(--fs-small);line-height:1.3;text-wrap:balance}
.note b{color:var(--ui-fg);font-weight:600}
.go{display:flex;align-items:center;gap:8px;box-sizing:border-box;width:100%;min-height:34px;padding:2px 4px 2px 8px;border-radius:var(--r-md);text-align:left}
.go:hover{background:var(--fill)}
.go .lab{flex:1}
.go .in{flex:none;color:var(--ui-muted);font-size:var(--fs-small)}
.go .ic{color:var(--ui-muted);width:calc(13px * var(--ui-scale));height:calc(13px * var(--ui-scale))}
.empty{padding:14px 8px;color:var(--ui-muted)}
.empty p{margin:0 0 10px}
.launcher{position:absolute;display:grid;place-items:center;width:38px;height:38px;border-radius:var(--ui-radius);pointer-events:auto;background:var(--ui-bg);color:var(--ui-fg);box-shadow:0 8px 24px rgba(10,5,25,.5),0 0 0 1px var(--edge);touch-action:none}
.launcher.top-left{top:12px;left:12px}.launcher.top-right{top:12px;right:12px}.launcher.bottom-left{bottom:12px;left:12px}.launcher.bottom-right{bottom:12px;right:12px}
.err{color:var(--ui-danger)}
.reason{grid-column:1/-1;font-size:var(--fs-small);overflow-wrap:anywhere}
.reason:empty{display:none}
[aria-invalid=true]{outline:2px dashed var(--ui-danger);outline-offset:-2px}
.row.rich>.col{grid-column:1/3}
.row.rich>.ctl{grid-column:3}
.row .num.sm{min-width:0}
.ecanvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:auto;touch-action:none}
.ebar{position:absolute;left:0;right:0;margin:0 auto;width:max-content;display:flex;align-items:center;gap:2px;max-width:calc(100vw - 20px);flex-wrap:nowrap;justify-content:center;padding:4px;border-radius:var(--ui-radius);pointer-events:auto;background:var(--ui-bg);box-shadow:0 8px 24px rgba(10,5,25,.5),0 0 0 1px var(--edge);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
.ebar[data-side="top"]{top:calc(10px + var(--safe-top))}
.ebar[data-side="bottom"]{bottom:calc(10px + var(--safe-bottom) + env(safe-area-inset-bottom, 0px))}
.ebar.moved{margin:0;right:auto;bottom:auto}
.ebar .grip{display:grid;place-items:center;width:18px;align-self:stretch;border-radius:var(--r-sm);color:var(--ui-muted);cursor:grab;touch-action:none}
.ebar .grip:hover{background:var(--fill);color:var(--ui-fg)}
.ebar > *,.ebar .acts > *{flex-shrink:0}
.ebar .acts{display:inline-flex;align-items:center;gap:2px}
.ebar.two{flex-wrap:wrap;width:calc(100vw - 20px)}
.ebar.two .esep{display:none}
.ebar.two>.tool,.ebar.two .addwrap,.ebar.two .addwrap .tool{flex:1 1 0}
.ebar.two .acts{flex-basis:100%;justify-content:flex-start;margin-top:2px;padding-top:4px;border-top:1px solid var(--rule)}
.ebar.two .acts .btn{margin-left:auto}
.ebar .addwrap{position:relative;display:inline-flex}
.ebar.two .addwrap{position:static}
.ebar .tool{display:inline-flex;align-items:center;justify-content:center;gap:3px;width:40px;height:30px;border-radius:var(--r-md);color:var(--ui-muted)}
.ebar .tool:hover{background:var(--fill);color:var(--ui-fg)}
.ebar .tool[aria-pressed="true"],.ebar .add[aria-expanded="true"],.ebar .add.placing{background:var(--on);color:var(--ui-fg);box-shadow:inset 0 0 0 1px var(--sel)}
.ebar .tool .k{font:600 var(--fs-micro)/1 var(--ui-mono);color:var(--ui-muted)}
.ebar .tool:hover .k,.ebar .tool[aria-pressed="true"] .k{color:inherit}
.ebar .tool[disabled],.ebar .tool.cant{opacity:.4;cursor:default}
.ebar .tool[disabled]:hover,.ebar .tool.cant:not([aria-pressed="true"]):hover{background:none;color:var(--ui-muted)}
.ebar .tool.cant:not([aria-pressed="true"]):hover .k{color:var(--ui-muted)}
.ebar .esep{width:1px;height:18px;margin:0 4px;background:var(--edge)}
.ebar .btn{min-height:30px}
.ebar.coarse .tool{width:44px;height:44px}
.ebar.coarse .ic{width:20px;height:20px}
.ebar.coarse .btn{min-height:44px;padding:0 16px}
.ebar.coarse .grip{width:24px}
.ebar.coarse .k{display:none}
.epop{position:absolute;left:0;display:flex;flex-direction:column;gap:2px;min-width:min(180px,calc(100vw - 32px));max-width:min(320px,calc(100vw - 32px));max-height:45vh;overflow:auto;overscroll-behavior:contain;padding:4px;border-radius:var(--ui-radius);background:var(--ui-bg);box-shadow:var(--pop);pointer-events:auto;z-index:1}
.ebar[data-side="top"] .epop{top:calc(100% + 8px)}
.ebar[data-side="bottom"] .epop{bottom:calc(100% + 8px)}
.ebar.two .epop{left:auto;right:4px}
.epop button{display:flex;flex:none;align-items:center;gap:8px;min-height:34px;padding:4px 10px;overflow-wrap:anywhere;border-radius:var(--r-md);text-align:left}
.epop button:hover,.epop button[aria-pressed="true"]{background:var(--fill)}
.sw8{display:grid;place-items:center;flex:none;width:22px;height:22px;border-radius:var(--r-sm);background:var(--c,var(--field));color:var(--i,#fff);font-size:var(--fs-small);font-weight:600}
.ecustom{position:absolute;pointer-events:auto}
.ecustom[data-side="top"]{top:calc(10px + var(--safe-top));left:0;right:0;margin:0 auto;width:max-content}
.ecustom[data-side="bottom"]{bottom:calc(10px + var(--safe-bottom) + env(safe-area-inset-bottom, 0px));left:0;right:0;margin:0 auto;width:max-content}
.menu .head.drag{cursor:grab;touch-action:none}
.menu.moved{right:auto;bottom:auto}
.menu.tied{box-shadow:0 16px 48px rgba(10,5,25,.65),0 0 0 1px var(--ui-line)}
.ehint{position:absolute;left:0;right:0;margin:0 auto;width:max-content;max-width:calc(100vw - 20px);padding:5px 12px;border-radius:99px;background:var(--ui-bg);color:var(--ui-fg);font-size:var(--fs-small);pointer-events:none;box-shadow:0 2px 6px rgba(10,5,25,.4),0 0 0 1px var(--edge);transition:opacity .2s}
.ehint[hidden],.note[hidden],.rst[hidden]{display:none}
.menu[hidden]{display:none}
.menu.dock{left:8px;right:8px;width:auto}
.menu.dock[data-edge="bottom"]{bottom:calc(8px + var(--safe-bottom) + env(safe-area-inset-bottom, 0px));--from:translateY(4px)}
.menu.dock[data-edge="top"]{top:calc(8px + var(--safe-top))}
.body.more::after{content:"";display:block;position:sticky;bottom:0;height:32px;margin:-32px -12px 0;background:linear-gradient(transparent,var(--ui-bg));pointer-events:none}
.menu.dock .body.more::after{display:none}
.menu.dock.more::after{content:"Scroll down";flex:none;height:22px;color:var(--ui-muted);font-size:var(--fs-small);font-weight:600;line-height:22px;text-align:center}
.menu:not(.dock) .body.more{scroll-padding-bottom:32px}
.body{overscroll-behavior:contain}
.manual{display:grid;gap:4px;margin:8px;color:var(--ui-fg)}
.manual textarea{user-select:text}
.ebar .tool[aria-pressed=true],.seg button[aria-pressed=true],.tabs button[aria-pressed=true]{text-decoration:underline;text-underline-offset:3px}
.ebar .tool[aria-pressed=true] .ic{stroke-width:2.5}
.ebar .tool.cant .ic{border-bottom:2px dashed currentColor}
.ebar .tool.cant[aria-pressed=true]{opacity:1}
.ohead{gap:8px;padding:10px 12px 6px 14px}
.ohead .title{flex:0 1 auto}
.kind{display:inline-flex;align-items:center;flex:none;height:20px;padding:0 8px;border-radius:99px;background:var(--fill);color:var(--ui-muted);font:600 var(--fs-micro)/1 var(--ui-font);white-space:nowrap}
.oacts{display:flex;flex-direction:column;gap:1px}
.oact{display:grid;grid-template-columns:auto minmax(0,1fr) auto;column-gap:10px;align-items:start;align-content:center;box-sizing:border-box;width:100%;min-height:34px;padding:6px 8px;border-radius:var(--r-md);text-align:left}
.oact:hover{background:var(--fill)}
.oact>.ic{margin-top:1px;color:var(--ui-line)}
.oact b{display:block;font-weight:600;line-height:1.3}
.oact small{display:block;margin-top:1px;color:var(--ui-muted);font-size:var(--fs-small);line-height:1.35}
.oact>.kind{align-self:center}
.oact.danger b,.oact.danger>.ic{color:var(--ui-danger)}
.oact.danger:hover{background:rgba(240,82,127,.13)}
.oact[aria-disabled="true"]{cursor:default}
.oact[aria-disabled="true"]:hover{background:none}
.oact[aria-disabled="true"] b,.oact[aria-disabled="true"]>.ic{color:color-mix(in srgb,var(--ui-fg) 50%,transparent)}
.pform{display:flex;flex-direction:column;gap:6px;margin:2px 8px 8px 34px}
.pform label{display:flex;flex-direction:column;gap:3px;color:var(--ui-muted);font-size:var(--fs-small)}
.pform input.txt{width:100%}
.pform .btns{justify-content:flex-end;padding:0}
.fold>.gh{margin-top:0;letter-spacing:0;text-transform:none}
.gh .n{margin-left:auto;font-weight:400}
.std{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px;padding:2px 8px 0}
.std .btn{justify-content:flex-start;gap:6px;min-width:0;padding:0 10px;white-space:nowrap}
.std .btn .ic{color:var(--ui-muted)}
.std .btn.danger .ic{color:inherit}
.std .btn[aria-disabled="true"],.std .btn[aria-disabled="true"]:hover{background:none;border-color:var(--rule);color:color-mix(in srgb,var(--ui-muted) 70%,transparent);cursor:default}
.std .btn[aria-disabled="true"] .ic{color:inherit}
@media (pointer:coarse){input.num,input.txt,.search,textarea,select{font-size:16px}.row{min-height:40px}.go,.epop button{min-height:44px}input[type=range]{height:40px}.seg button,.tabs button{height:36px;min-width:40px}.sw{width:52px;height:32px}.sw::after{width:26px;height:26px}.sw[aria-checked="true"]::after{transform:translateX(20px)}.btn,.grp>.gh{min-height:40px}.chip{height:32px;padding:0 8px 0 12px}.x{width:40px;height:40px}.search{height:40px}.clr{top:4px;width:32px;height:32px}.rst{width:24px;height:24px}.rst::before{content:"";position:absolute;inset:-10px -6px}.oact{min-height:44px}.menu:not(.at-center):not(.at-pointer){width:min(380px,calc(100vw - 24px))}}
@media (max-width:360px){
  .menu .row:not(.free){grid-template-columns:minmax(0,1fr) 68px}
  .menu .row:not(.free)>.name,.menu .row:not(.free)>.lab{grid-column:1/-1}
  .menu .row.free{grid-template-columns:minmax(0,1fr) auto}
  .menu .row.free>.name,.menu .row.free>.lab{grid-column:1/-1}
  .menu .row.free>.ctl{grid-column:1/-1;max-width:100%}
  .menu .row.rich>.col{grid-column:1/-1}
  .menu .row .seg{flex-wrap:wrap;max-width:100%}
  .std{grid-template-columns:1fr}
}
@media (forced-colors:active){
  .menu,.ebar,.epop,.ehint{border:1px solid CanvasText;background:Canvas}
  button,.sw{border:1px solid ButtonText}
  .sw::after,.sw[aria-checked=true]::after{forced-color-adjust:none;background:ButtonText}
  .ebar .tool[aria-pressed=true],.tabs button[aria-pressed=true],.seg button[aria-pressed=true],.ebar .add[aria-expanded=true],.ebar .add.placing{border:3px double Highlight}
  .ebar .tool.cant,.ebar .tool[disabled],.btn[disabled],.std .btn[aria-disabled=true],.oact[aria-disabled=true]{color:GrayText;opacity:1;border-style:dashed}
  button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,.f{outline:3px solid Highlight}
  input[type=range]::-webkit-slider-runnable-track{forced-color-adjust:none;background:ButtonText}
  input[type=range]::-webkit-slider-thumb{forced-color-adjust:none;background:Highlight;border:1px solid Canvas}
  input[type=range]::-moz-range-track{forced-color-adjust:none;background:ButtonText}
  input[type=range]::-moz-range-thumb{forced-color-adjust:none;background:Highlight;border:1px solid Canvas}
}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const short = (v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 60 ? `${s.slice(0, 57)}…` : String(s);
};
const fmt = (v, step) => {
  if (typeof v !== 'number') return String(v);
  const d = step && step < 1 ? Math.min(4, String(step).split('.')[1]?.length ?? 2) : Math.abs(v) < 10 && !Number.isInteger(v) ? 2 : 1;
  return String(Number.isInteger(v) ? v : Math.round(v * 10 ** d) / 10 ** d);
};

/** A text field or another control that wants the keys (the game's own fields included). */
export function isTyping(t) {
  if (!t || !t.tagName) return false;
  if (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  return t.tagName === 'INPUT' && !['button', 'range', 'checkbox', 'color', 'radio', 'submit', 'reset'].includes(String(t.type).toLowerCase());
}

/**
 * Draw the editor's in-game UI for a core.
 * @param {any} core an EditorCore
 * @param {{ document?: Document, production?: boolean, act?: (id: string, params?: object) => any,
 *   paused?: () => boolean, setPaused?: (on: boolean) => void, devKeys?: boolean, onReset?: (ids: string[]) => void,
 *   runSave?: (id: string) => any, changesExtra?: () => string, safeArea?: { top?: number, bottom?: number } }} [opts]
 *   `safeArea`: bands in px at the top and bottom of the page that the game keeps for itself (its HUD, a caption):
 *   the Edit bar and the menus in a corner stay clear of them.
 */
export function createUi(core, opts = {}) {
  const doc = opts.document ?? globalThis.document;
  const win = doc?.defaultView ?? globalThis;
  const production = Boolean(opts.production ?? core.production);
  const act = (id, params) => {
    const editorAction = Object.hasOwn(core.merged.actions, id);
    try {
      return editorAction ? core.act(id, params ?? {}) : opts.act ? opts.act(id, params ?? {}) : { ok: false, error: `unknown action '${id}'` };
    } catch (err) {
      return { ok: false, error: String(err?.message ?? err) };
    }
  };
  const S = {
    open: new Map(),
    order: [],
    focus: null,
    fIdx: 0,
    ring: false,
    rev: -1,
    vrev: -1,
    D: null,
    search: '',
    groups: new Map(),
    tabs: new Map(),
    pausedBy: new Set(),
    /** The game was already paused when the first pausing menu or Edit mode came (closing them leaves it paused). */
    pauseWasOn: false,
    /** Keys whose key-down the UI used: only their key-ups are kept from the game. */
    ateKeys: new Set(),
    /** A pad button closed a menu or left Edit mode: the input stays taken until every button is released. */
    padLatch: false,
    /** Focus lists per open menu (a click moves the focus ring to what was clicked). */
    Fs: new Map(),
    pointerDown: false,
    dirty: false,
    pad: { prev: [], hold: null, owner: null, rest: false, diagnostic: Boolean(win[Symbol.for('game-editor.pad-borrowed')]) },
    raf: 0,
    lastRead: 0,
    destroyed: false,
  };
  const host = doc.createElement('div');
  host.setAttribute('data-editor-ui', '');
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483000;';
  const root = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = CSS;
  const layer = doc.createElement('div');
  layer.className = 'layer';
  const elayer = doc.createElement('div');
  elayer.className = 'elayer';
  root.append(style, elayer, layer);
  const mount = () => (doc.body ?? doc.documentElement).append(host);
  if (doc.body) mount();
  else doc.addEventListener('DOMContentLoaded', mount, { once: true });
  // A held game key or pointer must not keep moving a player behind a menu. The starter drops its held inputs.
  const takeInput = () => win.dispatchEvent(new win.Event('game-editor-input-taken'));

  /** h('div', { class, text, on: { click } }, ...children) */
  function h(tag, attrs, ...kids) {
    const n = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs ?? {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') n.textContent = String(v);
      else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
      else if (k === 'value') n.value = v;
      else n.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of kids.flat(3)) if (c !== undefined && c !== null && c !== false) n.append(typeof c === 'string' ? doc.createTextNode(c) : c);
    return n;
  }
  /** One of ICONS as an inline SVG: lines in the text colour on a 20 px grid (a `fill` entry is drawn solid). */
  function icon(name) {
    const def = ICONS[name];
    const solid = !Array.isArray(def);
    const svg = doc.createElementNS(SVG_NS, 'svg');
    const attrs = { class: 'ic', viewBox: '0 0 20 20', 'aria-hidden': 'true', focusable: 'false', ...(solid ? { fill: 'currentColor' } : { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }) };
    for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
    for (const d of solid ? def.fill : def) {
      const p = doc.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.append(p);
    }
    return svg;
  }

  // --- what the core declares ----------------------------------------------------------------------

  const desc = () => {
    if (!S.D) {
      try {
        S.D = core.describe();
      } catch {
        S.D = null;
      }
    }
    return S.D;
  };
  const knobs = () => (desc()?.knobSets ?? []).flatMap((s) => s.knobs.map((k) => ({ ...k, setLabel: s.label, setName: s.name, groups: s.groups })));
  const knobById = (id) => knobs().find((k) => k.id === id) ?? null;
  /**
   * Panels placed in the game now. A panel whose doc says `for` shows only while one of those knob sets or declarations
   * is declared (as in the window). Kept per describe(): the pad poll reads it every frame.
   */
  let placedPanels = { D: undefined, list: [] };
  const gamePanels = () => {
    const D = desc();
    if (placedPanels.D !== D) {
      const names = [...(D?.knobSets ?? []).map((s) => s.name), ...(D?.declarations ?? [])];
      const here = (p) => {
        const f = panelDoc(p).for;
        return f === undefined || [f].flat().some((w) => names.includes(w));
      };
      placedPanels = { D, list: (D?.panels ?? []).filter((p) => p.placed?.game && here(p)) };
    }
    return placedPanels.list;
  };
  const panelDoc = (p) => {
    try {
      const d = JSON.parse(p.source || 'null');
      return isObj(d) ? d : { items: [] };
    } catch {
      return { items: [] };
    }
  };
  /** In-game items that no in-game panel lists: they gather in the tweak menu. */
  const inGame = (x) => Boolean(x.placed?.game || (x.placed?.panel && x.show?.game === 'fallback'));
  function tweakItems() {
    const D = desc();
    if (!D) return { knobs: [], actions: [], readouts: [] };
    const listedInGame = new Set(gamePanels().map((p) => p.id));
    return {
      // in the window a fallback item is in the side panel; asking for the tweak menu shows it in the game anyway
      knobs: knobs().filter((k) => k.active && inGame(k) && !k.listedIn.some((pid) => listedInGame.has(pid))),
      actions: (D.actions ?? []).filter((a) => a.active !== false && inGame(a)),
      readouts: (D.readouts ?? []).filter((r) => r.active !== false && inGame(r)),
    };
  }
  /**
   * The game runs in the Play window's frame (Play marks its frame with data-pr-play="1"): its side panel shows the
   * knobs, so the tweak menu stays closed there. Asked each time: a page may be framed and unframed while it runs.
   */
  const framedByPlay = () => {
    try {
      return win.frameElement?.dataset?.prPlay === '1';
    } catch {
      // another origin's frame: not Play's
      return false;
    }
  };
  const hasTweaks = () => {
    if (!production && framedByPlay()) return false;
    const t = tweakItems();
    return t.knobs.length + t.actions.length + t.readouts.length > 0;
  };
  /** The in-game menus available now: { id, title, at, pause, open? }. */
  function menus() {
    const out = gamePanels().map((p) => ({ id: p.id, title: p.title, at: p.at ?? 'center', pause: Boolean(p.pause), open: p.open ?? null, shipped: p.ship }));
    if (hasTweaks()) out.push({ id: 'tweaks', title: production ? 'Settings' : 'Tweaks', at: desc()?.tweaksAt ?? 'top-right', pause: false, open: null, shipped: production });
    if (S.objMenu) {
      const rec = safe(() => core.entity(S.objMenu.id));
      if (rec) out.push({ id: 'object', title: objectName(rec), at: 'pointer', pause: false, open: null, shipped: false });
    }
    return out;
  }
  /** A thing by its kind: the type's label and which one of its kind this is ("Apple tree 3"). */
  function objectTitle(rec) {
    const label = typeInfo(rec.type)?.label;
    const nth = (safe(() => core.entities()) ?? []).filter((e) => e.type === rec.type).findIndex((e) => e.id === rec.id) + 1;
    return label && nth ? `${label} ${nth}` : rec.label;
  }
  /** A thing's name in its menu: the label the game gave it; one the game did not name goes by its kind ("Block 2"). */
  function objectName(rec) {
    return rec.label === `${typeInfo(rec.type)?.label ?? rec.type} ${rec.id}` ? objectTitle(rec) : rec.label;
  }
  /** A viewport too narrow to put a menu beside a thing: the object menu docks along an edge instead. */
  const docks = () => (win.innerWidth || 800) < 520;
  const menuById = (id) => menus().find((m) => m.id === id) ?? null;
  function safe(fn) {
    try {
      return fn();
    } catch {
      return null;
    }
  }

  // --- focus ----------------------------------------------------------------------------------------

  /** The focusable things of the focused menu, in order: { el, adjust?(dir), activate?() }. */
  let F = [];
  function setRing(on) {
    S.ring = on;
    paintFocus();
  }
  function paintFocus() {
    for (const el of layer.querySelectorAll('.f')) el.classList.remove('f');
    if (!S.focus || !S.ring || !F.length) return;
    S.fIdx = Math.max(0, Math.min(S.fIdx, F.length - 1));
    const f = F[S.fIdx];
    f.el.classList.add('f');
    f.el.scrollIntoView?.({ block: 'nearest' });
    if (!f.el.contains(root.activeElement) && !isTyping(root.activeElement)) {
      if (!isTyping(f.el)) f.el.focus?.({ preventScroll: true });
      else root.activeElement?.blur();
    }
  }
  function moveFocus(d) {
    if (!F.length) return;
    S.fIdx = (S.fIdx + d + F.length) % F.length;
    paintFocus();
  }
  const isModal = (id) => {
    const m = menuById(id);
    return Boolean(m && (m.at === 'center' || m.pause));
  };

  // --- controls ---------------------------------------------------------------------------------------

  /** Change a knob from the UI; refusals show on the row. */
  function setKnob(id, value, row) {
    const r = core.setKnob(id, value);
    if (!r || !r.ok) {
      if (row) row.title = r?.error ?? 'not changed';
      row?.classList.add('err');
      return false;
    }
    S.D = null;
    if (row?.classList.contains('err')) {
      row.classList.remove('err');
      row.title = knobById(id)?.hint || '';
    }
    paintCopy();
    return true;
  }
  /** A row's value: the number or text and its unit, together in the last column (`wide`: the two right columns). */
  function valueCell(text, unit, wide = false) {
    const n = h('span', { class: 'n', text });
    return { el: h('span', { class: wide ? 'val wide' : 'val' }, n, unit ? h('span', { class: 'unit', text: unit }) : null), n };
  }
  /** A control that is not a slider: it takes the two right columns of its row and sits at their right edge. */
  function control(row, ...kids) {
    row.classList.add('free');
    row.append(h('div', { class: 'ctl' }, kids));
  }
  /** Live updaters of the rendered controls, by knob id (values that change elsewhere show without a redraw). */
  let updaters = new Map();
  // Rebuilding the list (a search, a change elsewhere) must not discard an edit the game refused.
  const drafts = new Map();
  let errorId = 0;
  /** A knob's value as a tooltip says it: the number as its row shows it, with its unit; a switch as on or off. */
  const shown = (k, v) => `${typeof v === 'number' ? fmt(v, k.step) : typeof v === 'boolean' ? (v ? 'on' : 'off') : short(v)}${k.unit ? ` ${k.unit}` : ''}`;
  /** Put one knob back to its value when the page loaded, and show it at once. */
  function putBack(id) {
    const r = safe(() => core.resetKnobs([id]));
    if (!r || !r.ok) return;
    drafts.delete(id);
    S.D = null;
    const now = knobById(id);
    if (now) for (const fn of updaters.get(id) ?? []) fn(now.value, true);
    paintCopy();
  }
  /**
   * A row for one knob: { el, adjust, activate } (also registers the row as focusable). Without `bind` the row is the
   * knob's own: in a development build it then marks a value changed since the page loaded with a button beside the
   * label that puts it back (Delete on the focused row does the same).
   */
  function knobRow(k, label, bind) {
    const marks = !bind && !production && !k.readOnly && 'base' in k && typeof core.resetKnobs === 'function';
    bind ??= { get: () => knobById(k.id)?.value ?? k.value, set: (v, row) => setKnob(k.id, v, row) };
    const name = label || k.label;
    const row = h('div', { class: 'row', 'data-knob': k.id, title: k.hint || null, tabindex: '-1', role: 'group', 'aria-label': name });
    // the label's own tooltip is its full text (a long one is cut); the rest of the row says the knob's hint
    const labText = h('span', { class: 'lab', text: name, title: name });
    const f = { el: row };
    const update = [];
    const step = k.step ?? (k.type === 'int' ? 1 : num(k.min) && num(k.max) ? (k.max - k.min) / 50 : 0.1);
    const onUpdate = (fn) => update.push(fn);
    const fieldsInRow = [];
    const reason = h('div', { class: 'reason', role: 'alert', id: 'reason-' + ++errorId });
    const feedback = () => {
      let issue = '';
      for (const [i, field] of fieldsInRow.entries()) {
        const draft = drafts.get(k.id)?.get(i);
        if (draft) {
          field.setAttribute('aria-invalid', 'true');
          field.setAttribute('aria-describedby', reason.id);
          issue ||= draft.error;
        } else {
          field.removeAttribute('aria-invalid');
          field.removeAttribute('aria-describedby');
        }
      }
      row.classList.toggle('err', Boolean(issue));
      row.title = issue || k.hint || '';
      reason.textContent = issue ? `Not applied. ${issue} Current value: ${shown(k, bind.get())}` : '';
      const back = row.querySelector('.rst');
      if (back && issue) back.hidden = false;
    };
    // Keep drafts per coordinate. A valid Y edit leaves a rejected X visible and correctable.
    function editable(field, parse, format) {
      const i = fieldsInRow.push(field) - 1;
      const old = drafts.get(k.id)?.get(i);
      if (old) field.value = old.text;
      field.addEventListener('change', () => {
        let value;
        let error = '';
        try {
          value = parse(field.value);
        } catch {
          error = 'Check the JSON syntax.';
        }
        if (!error && !bind.set(value, row)) error = row.title || 'Check this value.';
        if (error) {
          if (!drafts.has(k.id)) drafts.set(k.id, new Map());
          drafts.get(k.id).set(i, { text: field.value, error });
        } else {
          drafts.get(k.id)?.delete(i);
          if (!drafts.get(k.id)?.size) drafts.delete(k.id);
          S.D = null;
          const live = bind.get();
          field.value = format(live);
          for (const fn of update) fn(live);
        }
        feedback();
      });
      onUpdate((v, reset) => {
        if (reset || (root.activeElement !== field && !drafts.get(k.id)?.has(i))) field.value = format(v);
      });
    }
    const ro = k.readOnly;
    let lab = labText;
    if (marks) {
      const base = JSON.stringify(k.base);
      const tip = `Put back ${shown(k, k.base)}`;
      const back = h('button', { class: 'rst', type: 'button', hidden: true, title: `${tip} (Del)`, 'aria-label': `${name}: ${tip}`, on: { click: () => f.reset() } }, icon('undo'));
      lab = h('span', { class: 'name' }, labText, back);
      const mark = (v) => {
        const changed = JSON.stringify(v) !== base;
        back.hidden = !changed && !drafts.has(k.id);
      };
      mark(k.value);
      onUpdate(mark);
      f.reset = () => {
        putBack(k.id);
        S.fIdx = Math.max(0, F.indexOf(f));
        row.focus({ preventScroll: true });
        setRing(true);
      };
    }
    if (k.control) {
      // the game draws this one (in the game's document)
      const box = h('div', { class: 'col' });
      row.append(h('div', { class: 'col' }, lab, box));
      const r = core.renderControl(k.control, box, { value: k.value, set: (v) => bind.set(v, row), spec: k, theme: controlTheme() });
      if (r && r.ok) {
        onUpdate((v) => r.update(v));
        (S.cleanups ??= []).push(() => r.destroy());
      }
    } else if (ro) {
      const val = valueCell(short(k.value), k.unit, true);
      row.append(lab, val.el);
      onUpdate((v) => (val.n.textContent = short(v)));
    } else if (k.type === 'number' || k.type === 'int' || k.type === 'angle') {
      const bounded = num(k.min) && num(k.max);
      row.append(lab);
      if (bounded) {
        const val = valueCell(fmt(k.value, k.step), k.unit);
        const rng = h('input', { type: 'range', min: k.min, max: k.max, step: k.type === 'int' ? 1 : k.step ?? 'any', value: k.value, 'aria-label': name });
        // how far along the track the thumb is (0 to 1): the track is filled up to there
        const fill = () => rng.style.setProperty('--pf', String(k.max > k.min ? Math.min(1, Math.max(0, (Number(rng.value) - k.min) / (k.max - k.min))) : 0));
        fill();
        rng.addEventListener('input', () => {
          fill();
          bind.set(Number(rng.value), row);
        });
        row.append(rng, val.el);
        onUpdate((v) => {
          if (root.activeElement !== rng) rng.value = v;
          fill();
          val.n.textContent = fmt(v, k.step);
        });
      } else {
        const inp = h('input', { class: 'num', type: 'text', inputmode: numMode(k), value: fmt(k.value, k.step), 'aria-label': name });
        editable(inp, numIn, (v) => fmt(v, k.step));
        control(row, inp, k.unit ? h('span', { class: 'unit', text: k.unit }) : null);
        f.activate = () => inp.focus();
      }
      f.adjust = (d) => {
        const cur = bind.get();
        bind.set(Math.round((cur + d * step) * 1e6) / 1e6, row);
      };
    } else if (k.type === 'boolean') {
      const sw = h('button', { class: 'sw', role: 'switch', 'aria-checked': String(Boolean(k.value)), 'aria-label': name });
      const word = h('span', { class: 'val', 'aria-hidden': 'true', text: k.value ? 'On' : 'Off' });
      const flip = () => bind.set(!(bind.get()), row);
      sw.addEventListener('click', flip);
      row.append(lab);
      control(row, sw, word);
      onUpdate((v) => {
        sw.setAttribute('aria-checked', String(Boolean(v)));
        word.textContent = v ? 'On' : 'Off';
      });
      f.activate = flip;
      f.adjust = (d) => bind.set(d > 0, row);
    } else if (k.type === 'select' && Array.isArray(k.options)) {
      const opts2 = k.options;
      const idx = () => Math.max(0, opts2.findIndex((o) => JSON.stringify(o.value) === JSON.stringify(bind.get())));
      row.append(lab);
      if (opts2.length <= 4) {
        const seg = h('div', { class: 'seg', role: 'group', 'aria-label': name });
        const btns = opts2.map((o, i) => h('button', { type: 'button', 'aria-pressed': String(i === idx()), text: o.label, on: { click: () => bind.set(o.value, row) } }));
        seg.append(...btns);
        control(row, seg);
        onUpdate(() => btns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === idx()))));
      } else {
        const sel = h('select', { 'aria-label': name }, opts2.map((o, i) => h('option', { value: String(i), text: o.label })));
        sel.value = String(idx());
        sel.addEventListener('change', () => bind.set(opts2[Number(sel.value)].value, row));
        control(row, sel);
        onUpdate(() => {
          if (root.activeElement !== sel) sel.value = String(idx());
        });
      }
      f.adjust = (d) => bind.set(opts2[(idx() + d + opts2.length) % opts2.length].value, row);
      f.activate = () => f.adjust(1);
    } else if (k.type === 'color') {
      const col = h('input', { type: 'color', value: String(k.value).slice(0, 7), 'aria-label': name });
      const hex = h('span', { class: 'val', text: String(k.value) });
      col.addEventListener('input', () => bind.set(col.value + String(bind.get() ?? '').slice(7), row));
      row.append(lab);
      control(row, col, hex);
      onUpdate((v) => {
        if (root.activeElement !== col) col.value = String(v).slice(0, 7);
        hex.textContent = String(v);
      });
      f.activate = () => col.click();
    } else if (k.type === 'text' || k.type === 'asset') {
      const inp = h('input', { class: 'txt', type: 'text', value: String(k.value ?? ''), 'aria-label': name });
      editable(inp, (v) => v, (v) => String(v ?? ''));
      row.append(lab);
      control(row, inp);
      f.activate = () => inp.focus();
    } else if (k.type === 'vector2' || k.type === 'vector3' || k.type === 'range') {
      const keys = k.type === 'range' ? [0, 1] : k.type === 'vector2' ? ['x', 'y'] : ['x', 'y', 'z'];
      const fields = keys.map((key) => {
        const axis = typeof key === 'number' ? (key ? 'high' : 'low') : key;
        const inp = h('input', { class: 'num sm', type: 'text', inputmode: numMode(k), value: fmt(k.value?.[key] ?? 0, k.step), 'aria-label': `${name} ${axis}`, title: `${name} ${axis}` });
        editable(inp, (text) => {
          const cur = bind.get();
          const next = Array.isArray(cur) ? [...cur] : { ...cur };
          next[key] = numIn(text);
          return next;
        }, (v) => fmt(v?.[key] ?? 0, k.step));
        return inp;
      });
      row.append(lab);
      control(row, fields);
      f.activate = () => fields[0].focus();
    } else {
      // curves, gradients, structs and other rich values: a preview, and the value as JSON to edit
      const prev = h('div', { class: 'prev', text: short(k.value) });
      row.classList.add('rich');
      const area = h('textarea', { hidden: !drafts.has(k.id), 'aria-label': name, spellcheck: 'false' });
      const col = h('div', { class: 'col' }, lab, prev, area);
      const edit = h('button', { class: 'btn', type: 'button', text: 'Edit', 'aria-label': 'Edit ' + name, 'aria-expanded': String(!area.hidden) });
      const json = (v) => JSON.stringify(v, null, 1);
      editable(area, JSON.parse, json);
      const toggle = () => {
        area.hidden = !area.hidden;
        edit.setAttribute('aria-expanded', String(!area.hidden));
        if (!area.hidden) {
          if (!drafts.has(k.id)) area.value = json(bind.get());
          area.focus();
        }
      };
      edit.addEventListener('click', toggle);
      row.append(col);
      control(row, edit);
      onUpdate((v) => (prev.textContent = short(v)));
      f.activate = toggle;
    }
    if (fieldsInRow.length) {
      row.append(reason);
      feedback();
      onUpdate(feedback);
    }
    updaters.set(k.id, [...(updaters.get(k.id) ?? []), (v, reset) => update.forEach((fn) => fn(v, reset))]);
    if (!ro) F.push(f);
    return row;
  }
  function inactiveRow(text) {
    return h('div', { class: 'row inactive' }, h('span', { class: 'lab', text }));
  }
  const lastWord = (id) => String(id).split('.').pop().replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  function actionButton(a, label, params) {
    const legal = a ? a.legal !== false : false;
    const b = h('button', { class: 'btn', type: 'button', disabled: legal ? null : true, title: a?.hint || null, text: label || a?.label || lastWord(a?.id ?? '') });
    const run = () => {
      if (!a || b.disabled) return;
      const r = act(a.id, params ?? {});
      if (r && r.ok === false) b.title = r.error;
    };
    b.addEventListener('click', run);
    if (legal) F.push({ el: b, activate: run });
    if (a) actionBtns.push({ id: a.id, b });
    return b;
  }
  /** Action buttons drawn now: their legality is checked again with the readouts (a menu left open while playing). */
  const actionBtns = [];
  function checkActions() {
    if (!actionBtns.length || typeof core.actionsLegal !== 'function') return;
    const legal = safe(() => core.actionsLegal(actionBtns.map(({ id }) => id))) ?? {};
    if (actionBtns.some(({ id, b }) => Boolean(legal[id]) === b.disabled)) {
      S.D = null;
      render(false);
    }
  }
  /** One panel item (the same format as the window's panels). `depth`: how many groups it is inside. */
  function item(it, menuId, depth = 0) {
    if (!isObj(it)) return null;
    const D = desc();
    if (typeof it.knob === 'string') {
      const k = knobById(it.knob);
      if (!k) return inactiveRow(it.label || lastWord(it.knob));
      if (!k.active) return null;
      return knobRow(k, it.label);
    }
    if (typeof it.group === 'string') {
      const key = `${menuId}:${it.group}`;
      const open = S.groups.has(key) ? S.groups.get(key) : !it.collapsed;
      const grp = h('div', { class: 'grp', 'data-open': String(open) });
      const head = h('button', { class: 'gh', type: 'button', 'aria-expanded': String(open) }, icon('right'), it.group);
      const toggle = () => {
        S.groups.set(key, !open);
        render();
      };
      head.addEventListener('click', toggle);
      F.push({ el: head, activate: toggle });
      grp.append(head);
      if (open) grp.append(h('div', { class: 'gb' }, (it.items ?? []).map((x) => item(x, menuId, depth + 1))));
      return grp;
    }
    if (Array.isArray(it.row)) return h('div', { class: 'btns' }, it.row.map((x) => item(x, menuId, depth)));
    if (Array.isArray(it.tabs)) {
      const tabs = it.tabs.filter(isObj);
      if (!tabs.length) return null;
      const key = `${menuId}:${tabs.map((t) => t.label).join('|')}`;
      const cur = Math.min(S.tabs.get(key) ?? 0, tabs.length - 1);
      const bar = h('div', { class: 'tabs', role: 'tablist' });
      tabs.forEach((t, i) => {
        const b = h('button', { type: 'button', role: 'tab', 'aria-pressed': String(i === cur), text: String(t.label ?? i + 1) });
        const pick = () => {
          S.tabs.set(key, i);
          render();
        };
        b.addEventListener('click', pick);
        F.push({ el: b, activate: pick, adjust: (d) => {
          S.tabs.set(key, (cur + d + tabs.length) % tabs.length);
          render();
        } });
        bar.append(b);
      });
      return h('div', null, bar, (tabs[cur].items ?? []).map((x) => item(x, menuId, depth)));
    }
    // one heading for a first-level group, in every menu; the smaller one only inside a group
    if (typeof it.heading === 'string') return h('div', { class: depth ? 'sub' : 'sec', text: it.heading });
    if (typeof it.text === 'string') return h('p', { class: 't', text: it.text });
    if (it.separator !== undefined) return h('div', { class: 'sep' });
    if (typeof it.action === 'string') {
      const a = (D?.actions ?? []).find((x) => x.id === it.action);
      if (!a) return h('div', { class: 'btns' }, h('button', { class: 'btn', type: 'button', disabled: true, text: it.label || lastWord(it.action) }));
      return h('div', { class: 'btns' }, actionButton(a, it.label, isObj(it.params) ? it.params : undefined));
    }
    if (typeof it.button === 'string') {
      const b = h('button', { class: 'btn', type: 'button', text: it.button, title: it.hint || null });
      const run = () => runSteps(it);
      b.addEventListener('click', run);
      F.push({ el: b, activate: run });
      return h('div', { class: 'btns' }, b);
    }
    if (typeof it.readout === 'string') {
      const r = (D?.readouts ?? []).find((x) => x.name === it.readout);
      if (!r) return inactiveRow(it.label || lastWord(it.readout));
      return readoutRow(r, it.label);
    }
    if (typeof it.custom === 'string') {
      const k = knobById(it.bind);
      if (!k) return inactiveRow(lastWord(it.bind || it.custom));
      return knobRow({ ...k, control: it.custom }, it.label);
    }
    return null;
  }
  const readers = [];
  function readoutRow(r, label) {
    const val = valueCell('…', r.unit, true);
    readers.push({ name: r.name, el: val.n, unit: r.unit });
    return h('div', { class: 'row' }, h('span', { class: 'lab', text: label || r.label }), val.el);
  }
  /** A panel button: its knob values (one refresh), then its steps in order; a refused action stops it. */
  function runSteps(it) {
    const list = [...(isObj(it.set) ? [{ set: it.set }] : []), ...(Array.isArray(it.do) ? it.do : [])];
    for (const st of list) {
      if (!isObj(st)) continue;
      if (isObj(st.set)) {
        const ok = core.batch(() => Object.entries(st.set).every(([id, v]) => core.setKnob(id, v)?.ok));
        if (!ok) return;
      } else if (typeof st.action === 'string') {
        const r = act(st.action, isObj(st.params) ? st.params : {});
        if (r && r.ok === false) return;
      } else if (typeof st.save === 'string' && opts.runSave) opts.runSave(st.save);
    }
  }

  // --- menus --------------------------------------------------------------------------------------------

  const theme = () => ({ ...DEFAULT_THEME, ...(desc()?.theme ?? {}) });
  /** A custom control's ctx.theme: the keys the window gives (panel, border, mono too) and the in-game ones. */
  const controlTheme = () => {
    const t = theme();
    return { ...t, panel: t.bg, border: t.muted, mono: LOOK.mono };
  };
  /**
   * The bands the game keeps for itself, in px: the ones this Edit mode was started with, else createUi's `safeArea`,
   * else the one the core describes.
   */
  const safeArea = () => {
    const a = S.edit?.band ?? opts.safeArea ?? desc()?.safeArea;
    const px = (v) => (num(v) && v > 0 ? v : 0);
    return { top: px(a?.top), bottom: px(a?.bottom) };
  };
  function applyTheme() {
    const t = theme();
    const own = desc()?.theme ?? {};
    const band = safeArea();
    host.style.setProperty('--ui-accent', t.accent);
    host.style.setProperty('--ui-accent-text', t.accentText);
    host.style.setProperty('--ui-bg', t.bg);
    host.style.setProperty('--ui-fg', t.fg);
    host.style.setProperty('--ui-muted', t.muted);
    host.style.setProperty('--ui-danger', t.danger);
    host.style.setProperty('--ui-font', t.font);
    host.style.setProperty('--ui-mono', LOOK.mono);
    host.style.setProperty('--ui-radius', `${t.radius}px`);
    host.style.setProperty('--ui-scale', String(t.scale));
    // a game's own accent draws the focus ring too and needs no violet edge or cyan glow; its own font sets the titles
    host.style.setProperty('--ui-focus', own.accent ? t.accent : LOOK.focus);
    host.style.setProperty('--ui-edge', own.accent ? 'transparent' : LOOK.edge);
    host.style.setProperty('--ui-glow', own.accent ? '0 0 0 transparent' : LOOK.glow);
    host.style.setProperty('--ui-title', own.font ? t.font : LOOK.title);
    // a slider's filled part: the lighter violet reads on the dark panel; a game's own accent is used as it is
    host.style.setProperty('--ui-range', own.accent ? t.accent : LOOK.line);
    // the outline of the selected thing, and of the menu tied to it
    host.style.setProperty('--ui-line', own.accent ? t.accent : LOOK.line);
    // the inner steps (fills, outlines, a field's boundary, rules) are violet with the default look; a game with its
    // own background or accent gets them from its text colour, so they sit on any panel, and what is selected (a
    // pressed segment, tab or tool) is tinted and outlined in its accent
    const fg = (pct) => `color-mix(in srgb, ${t.fg} ${pct}%, transparent)`;
    const steps = own.bg || own.accent ? { '--fill': fg(8), '--fill-2': fg(14), '--edge': fg(34), '--rule': fg(14), '--field': fg(38), '--sel': t.accent, '--on': `color-mix(in srgb, ${t.accent} 25%, transparent)` } : {};
    for (const el of [layer, elayer]) for (const name of ['--fill', '--fill-2', '--edge', '--rule', '--field', '--sel', '--on']) {
      if (steps[name]) el.style.setProperty(name, steps[name]);
      else el.style.removeProperty(name);
    }
    host.style.setProperty('--safe-top', `${band.top}px`);
    host.style.setProperty('--safe-bottom', `${band.bottom}px`);
  }

  function clearSearch() {
    S.search = '';
    S.ring = false;
    render();
    root.querySelector('.search')?.focus();
  }
  /**
   * What a search finds in the other in-game menus: the knobs, buttons and readouts they list whose label holds `q`
   * (lower case), as { menu, title, label }, at most eight.
   */
  function otherMatches(q) {
    const D = desc();
    const hits = [];
    for (const p of gamePanels()) {
      const seen = new Set();
      const walk = (items, reveal = []) => {
        for (const it of items) {
          if (!isObj(it)) continue;
          let label = null;
          if (typeof it.knob === 'string' || typeof it.custom === 'string') {
            const k = knobById(it.knob ?? it.bind);
            if (k && k.active) label = it.label || k.label;
          } else if (typeof it.action === 'string') {
            const a = (D?.actions ?? []).find((x) => x.id === it.action);
            if (a) label = it.label || a.label || lastWord(a.id);
          } else if (typeof it.button === 'string') label = it.button;
          else if (typeof it.readout === 'string') {
            const r = (D?.readouts ?? []).find((x) => x.name === it.readout);
            if (r) label = it.label || r.label;
          }
          if (label && String(label).toLowerCase().includes(q) && !seen.has(label)) {
            seen.add(label);
            hits.push({ menu: p.id, title: p.title, label: String(label), reveal });
          }
          const inside = typeof it.group === 'string' ? [...reveal, () => S.groups.set(`${p.id}:${it.group}`, true)] : reveal;
          for (const key of ['items', 'row']) if (Array.isArray(it[key])) walk(it[key], inside);
          if (Array.isArray(it.tabs)) {
            const tabs = it.tabs.filter(isObj);
            const key = `${p.id}:${tabs.map((t) => t.label).join('|')}`;
            tabs.forEach((tab, i) => walk(tab.items ?? [], [...reveal, () => S.tabs.set(key, i)]));
          }
        }
      };
      walk(panelDoc(p).items ?? []);
    }
    return hits.slice(0, 8);
  }
  function tweakBody(menuId) {
    const t = tweakItems();
    const q = S.search.trim().toLowerCase();
    const hit = (label) => !q || String(label).toLowerCase().includes(q);
    const search = h('input', { class: 'search', type: 'search', placeholder: 'Search', value: S.search, 'aria-label': 'Search' });
    search.addEventListener('input', () => {
      S.search = search.value;
      const start = search.selectionStart;
      const end = search.selectionEnd;
      S.ring = false;
      render();
      const again = root.querySelector('.search');
      if (again) {
        again.focus();
        again.setSelectionRange(start, end);
      }
    });
    F.push({ el: search, activate: () => search.focus() });
    // the field's own clear button (the browser's is hidden); the arrow keys go from the field straight to the results
    const clear = S.search ? h('button', { class: 'clr', type: 'button', 'aria-label': 'Clear search', title: 'Clear search', on: { click: clearSearch } }, icon('x')) : null;
    const out = [h('div', { class: 'find' }, icon('search'), search, clear)];
    const sets = new Map();
    for (const k of t.knobs) {
      const path = k.id.slice(k.setName.length + 1);
      const groups = (k.groups ?? []).filter((g) => path.startsWith(`${g.path}.`));
      if (!hit(k.label) && !hit(k.setLabel) && !groups.some((g) => hit(g.label))) continue;
      if (!sets.has(k.setLabel)) sets.set(k.setLabel, []);
      sets.get(k.setLabel).push([k, groups.sort((a, b) => b.path.length - a.path.length)[0]]);
    }
    // the sets are the first-level groups when their names show; else the groups inside the one set are
    const named = sets.size > 1 || t.actions.length > 0 || t.readouts.length > 0;
    for (const [label, list] of sets) {
      if (named) out.push(h('div', { class: 'sec', text: label }));
      // a knob inside a group gets the group's name above it (Ball, Paddles), once per run
      let last = null;
      for (const [k, g] of list) {
        if (g && g.path !== last) out.push(h('div', { class: named ? 'sub' : 'sec', text: g.label }));
        last = g ? g.path : null;
        out.push(knobRow(k));
      }
    }
    const acts = t.actions.filter((a) => hit(a.label || a.id));
    if (acts.length) out.push(h('div', { class: 'sec', text: 'Actions' }), h('div', { class: 'btns' }, acts.map((a) => actionButton(a))));
    const reads = t.readouts.filter((r) => hit(r.label));
    if (reads.length) {
      out.push(h('div', { class: 'sec', text: 'Readouts' }));
      for (const r of reads) out.push(readoutRow(r));
    }
    // what the search finds in the other in-game menus: each line opens its menu
    const elsewhere = q ? otherMatches(q) : [];
    if (elsewhere.length) {
      out.push(h('div', { class: 'sec', text: 'In other menus' }));
      for (const hit of elsewhere) {
        const go = () => {
          for (const reveal of hit.reveal) reveal();
          if (!ui.open(hit.menu)) return;
          const panel = [...layer.querySelectorAll('.menu')].find((m) => m.dataset.menu === hit.menu);
          const label = [...panel.querySelectorAll('.lab, .btn')].find((el) => el.textContent === hit.label);
          const target = label?.closest('.row, .btn');
          if (!target) return;
          const index = F.findIndex((f) => f.el === target);
          if (index >= 0) S.fIdx = index;
          setRing(index >= 0);
          target.scrollIntoView({ block: 'nearest' });
          if (!target.matches('button, [tabindex]')) target.tabIndex = -1;
          target.focus({ preventScroll: true });
        };
        const b = h('button', { class: 'go', type: 'button', title: `Open ${hit.title}`, on: { click: go } }, h('span', { class: 'lab', text: hit.label }), h('span', { class: 'in', text: hit.title }), icon('right'));
        F.push({ el: b, activate: go });
        out.push(b);
      }
    }
    if (out.length === 1 && q) {
      clear?.remove();
      const again = h('button', { class: 'btn', type: 'button', text: 'Clear search', on: { click: clearSearch } });
      F.push({ el: again, activate: clearSearch });
      out.push(h('div', { class: 'empty' }, h('p', { role: 'status', text: `No ${production ? 'setting' : 'tweak'} matches "${S.search.trim()}".` }), again));
    } else if (out.length === 1) out.push(h('div', { class: 'empty', text: 'Nothing to tweak here now.' }));
    return out;
  }

  /** The lines of the Copy note: one per changed knob, then one per thing added, changed or deleted in the game. */
  function changeLines() {
    const lines = typeof core.changesText === 'function' ? core.changesText() : '';
    const extra = typeof opts.changesExtra === 'function' ? opts.changesExtra() : entityChanges();
    return [lines, extra].filter(Boolean).join('\n');
  }
  /** Change lines as the note the user pastes to their agent ('' for none). */
  const noteOf = (body) => (body ? `Live edits (made in the game, outside the playtest window):\n${body}\n` : '');
  /** Put text on the clipboard: true when it took. */
  async function toClipboard(text) {
    try {
      await win.navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = doc.createElement('textarea');
      const before = root.activeElement;
      try {
        ta.value = text;
        ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
        root.append(ta);
        ta.select();
        return doc.execCommand('copy');
      } catch {
        return false;
      } finally {
        ta.remove();
        before?.focus({ preventScroll: true });
      }
    }
  }
  /** Browser policy can refuse both clipboard paths. Keep a selectable copy in the originating menu. */
  function manualCopy(menu, text) {
    const body = menu?.querySelector('.body');
    if (!body || !menu.isConnected || S.focus !== menu.dataset.menu) return;
    const copy = h('textarea', { value: text, readonly: true, 'aria-label': 'Live edits' });
    body.querySelector('.manual')?.remove();
    body.append(h('label', { class: 'manual' }, 'Copy the selected edits to Agent Chat.', copy));
    copy.focus({ preventScroll: true });
    copy.select();
    copy.scrollIntoView({ block: 'nearest' });
  }
  /** The Copy button and the line beside it, while the tweak menu shows them; what the last copy said, and until when. */
  let copyUi = null;
  let copySaid = null;
  /** The Copy button works only when there is a change; beside it, how many there are, or what the last copy did. */
  function paintCopy() {
    if (!copyUi) return;
    const body = changeLines();
    const n = body ? body.split('\n').length : 0;
    const said = copySaid && performance.now() < copySaid.until ? copySaid.text : '';
    const count = n ? `${n} ${n === 1 ? 'change' : 'changes'}` : '';
    const text = said || (n ? `${count}: copy, then paste to your agent` : '');
    copyUi.btn.disabled = n === 0;
    // the count stands out from the rest of the line
    if (copyUi.note.textContent !== text) copyUi.note.replaceChildren(...(said || !n ? [text] : [h('b', { text: count }), text.slice(count.length)]));
    copyUi.note.hidden = !text;
  }
  async function copyChanges() {
    const menu = copyUi?.btn.closest('.menu');
    const text = noteOf(changeLines());
    const ok = Boolean(text) && (await toClipboard(text));
    if (text && !ok) manualCopy(menu, text);
    copySaid = { text: !text ? 'No changes yet' : ok ? 'Copied: paste it to your agent' : 'Copy failed', until: performance.now() + 3000 };
    paintCopy();
  }

  function menuEl(m) {
    const D = desc();
    const isTweaks = m.id === 'tweaks';
    const panel = isTweaks ? null : gamePanels().find((p) => p.id === m.id);
    const entry = S.open.get(m.id) ?? {};
    const at = entry.at ?? m.at;
    // the object menu: named by the thing and its kind, docked along an edge on a narrow viewport, out of the way of a drag
    const rec = m.id === 'object' ? safe(() => core.entity(S.objMenu?.id)) : null;
    const kind = rec ? typeInfo(rec.type) : null;
    const glyph = kind?.icon || String(kind?.label ?? rec?.type ?? '').slice(0, 1).toUpperCase();
    const named = Boolean(rec && kind && m.title !== objectTitle(rec));
    const dock = Boolean(rec && docks());
    const sec = h('section', { class: dock ? 'menu dock' : `menu at-${at}`, role: 'dialog', 'aria-label': rec ? `${m.title}${named ? `, ${kind.label}` : ''}: actions and properties` : m.title, 'data-menu': m.id });
    if (rec && S.edit?.drag?.hid) sec.hidden = true;
    sec.addEventListener('pointerdown', (ev) => {
      if (!ui.taken()) takeInput();
      S.focus = m.id;
      F = S.Fs.get(m.id) ?? [];
      const hit = F.findIndex((f) => f.el === ev.target || f.el.contains(ev.target));
      if (hit >= 0) S.fIdx = hit;
    });
    if (!dock && at === 'pointer' && entry.x !== undefined) {
      const vw = win.innerWidth || 800;
      const vh = win.innerHeight || 600;
      sec.style.left = `${Math.max(8, Math.min(entry.x + 12, vw - 310))}px`;
      sec.style.top = `${Math.max(8, Math.min(entry.y + 12, vh - 200))}px`;
    }
    const close = h('button', { class: 'x', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)' }, icon('x'));
    close.addEventListener('click', () => ui.close(m.id));
    // an object's head: its type's colour and glyph (its initial when it has none), its name, and its kind as a chip
    // when the game named it
    const head = rec
      ? h('div', { class: 'head ohead' }, h('span', { class: 'sw8', 'aria-hidden': 'true', style: kind?.color ? `--c:${kind.color};--i:${inkOn(kind.color)}` : null, text: glyph }), h('span', { class: 'title', text: m.title }), named ? h('span', { class: 'kind', text: kind.label }) : null, h('span', { class: 'grow' }), close)
      : h('div', { class: 'head' }, h('span', { class: 'title', text: m.title }), close);
    sec.append(head);
    // a floating card (a corner) can be dragged by its header; the spot is kept in this browser
    if (['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(at)) {
      head.classList.add('drag');
      head.title = 'Drag to move. Double-click or press Ctrl+Home to restore its corner.';
      // the grip shows that the card moves
      head.insertBefore(h('span', { class: 'mv', 'aria-hidden': 'true' }, icon('grip')), close);
      const spot = loadPos(`menu:${m.id}`);
      if (spot) {
        sec.classList.add('moved');
        sec.style.left = `${Math.max(4, Math.min(spot.x * (win.innerWidth || 800), (win.innerWidth || 800) - 120))}px`;
        sec.style.top = `${Math.max(4, Math.min(spot.y * (win.innerHeight || 600), (win.innerHeight || 600) - 60))}px`;
      }
      head.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || ev.isPrimary === false || ev.target.closest?.('button')) return;
        ev.preventDefault();
        head.setPointerCapture?.(ev.pointerId);
        const r = sec.getBoundingClientRect();
        const dx = ev.clientX - r.left;
        const dy = ev.clientY - r.top;
        let last = null;
        const move = (e) => {
          const vw = win.innerWidth || 800;
          const vh = win.innerHeight || 600;
          const x = Math.max(4, Math.min(e.clientX - dx, vw - r.width - 4));
          const band = safeArea();
          const y = Math.max(band.top + 4, Math.min(e.clientY - dy, vh - band.bottom - r.height - 4));
          sec.classList.add('moved');
          sec.style.left = `${x}px`;
          sec.style.top = `${y}px`;
          last = { x: x / vw, y: y / vh };
        };
        const up = () => {
          head.removeEventListener('pointermove', move);
          head.removeEventListener('pointerup', up);
          head.removeEventListener('pointercancel', up);
          if (last) savePos(`menu:${m.id}`, last);
        };
        head.addEventListener('pointermove', move);
        head.addEventListener('pointerup', up);
        head.addEventListener('pointercancel', up);
      });
      head.addEventListener('dblclick', (ev) => {
        if (ev.target.closest && ev.target.closest('button')) return;
        savePos(`menu:${m.id}`, null);
        render();
      });
    }
    // the tweak menu lists the other in-game menus, under their name: each chip opens one
    if (isTweaks) {
      const others = menus().filter((x) => x.id !== 'tweaks');
      if (others.length) {
        const chips = h('div', { class: 'chips' }, h('span', { class: 'sec', text: 'Other menus' }));
        for (const o of others) {
          const c = h('button', { class: 'chip', type: 'button' }, o.title, icon('right'));
          const go = () => ui.open(o.id);
          c.addEventListener('click', go);
          F.push({ el: c, activate: go });
          chips.append(c);
        }
        sec.append(chips);
      }
    }
    const body = h('div', { class: 'body' });
    const custom = panel && core.merged.panels[m.id]?.render;
    if (custom) {
      try {
        const cleanup = custom(body, { items: flatItems(panelDoc(panel).items ?? []), close: () => ui.close(m.id), theme: theme(), document: doc });
        if (typeof cleanup === 'function') (S.cleanups ??= []).push(cleanup);
      } catch (err) {
        body.append(h('div', { class: 'empty err', text: `This menu's render() threw: ${err?.message ?? err}` }));
      }
    } else if (isTweaks) body.append(...tweakBody(m.id));
    else if (m.id === 'object') body.append(...objectBody());
    else {
      const kids = (panelDoc(panel).items ?? []).map((x) => item(x, m.id)).filter(Boolean);
      body.append(...(kids.length ? kids : [h('div', { class: 'empty', text: 'Nothing here now.' })]));
    }
    sec.append(body);
    const foot = h('div', { class: 'foot' });
    if (isTweaks && D && !D.surfaces.panel && !production) {
      const copy = h('button', { class: 'btn', type: 'button', text: 'Copy changes', title: 'Copies a "Live edits" note to the clipboard: paste it to your agent', on: { click: copyChanges } });
      const note = h('span', { class: 'note', role: 'status' });
      F.push({ el: copy, activate: copyChanges });
      foot.append(copy, note);
      copyUi = { btn: copy, note };
    }
    const resettable = shippedKnobsIn(m);
    if (resettable.length && opts.onReset && panel?.reset !== false) {
      const reset = h('button', { class: 'btn', type: 'button', text: 'Reset to defaults' });
      const go = () => opts.onReset(resettable);
      reset.addEventListener('click', go);
      F.push({ el: reset, activate: go });
      foot.append(h('span', { class: 'grow' }), reset);
    }
    if (foot.childNodes.length) sec.append(foot);
    // last in the ring: a menu drawn by its own render() can still be closed from the keyboard or pad
    F.push({ el: close, activate: () => ui.close(m.id) });
    return sec;
  }
  /** Shipped knobs a menu shows (Reset to defaults puts them back for the player). */
  function shippedKnobsIn(m) {
    if (m.id === 'tweaks') return tweakItems().knobs.filter((k) => k.ship).map((k) => k.id);
    const panel = gamePanels().find((p) => p.id === m.id);
    if (!panel?.ship) return [];
    return knobs().filter((k) => k.listedIn.includes(m.id)).map((k) => k.id);
  }
  /** Items for a menu's own render(): knobs and actions, flattened. */
  function flatItems(items, out = []) {
    for (const it of items) {
      if (!isObj(it)) continue;
      if (typeof it.knob === 'string' || typeof it.custom === 'string') {
        const k = knobById(it.knob ?? it.bind);
        if (k) out.push({ id: k.id, kind: 'knob', label: it.label || k.label, spec: k, value: k.value, placed: k.placed, set: (v) => core.setKnob(k.id, v) });
      } else if (typeof it.action === 'string') {
        const a = (desc()?.actions ?? []).find((x) => x.id === it.action);
        if (a) out.push({ id: a.id, kind: 'action', label: it.label || a.label || a.id, act: () => act(a.id, it.params ?? {}) });
      } else if (typeof it.button === 'string') out.push({ id: it.button, kind: 'button', label: it.button, act: () => runSteps(it) });
      for (const k of ['items', 'row']) if (Array.isArray(it[k])) flatItems(it[k], out);
      if (Array.isArray(it.tabs)) for (const t of it.tabs) if (isObj(t)) flatItems(t.items ?? [], out);
    }
    return out;
  }

  /**
   * Draw every open menu again (after a declaration change, a flipped condition, a fold or a search). A redraw the loop
   * asks for (force false) waits while the user types in a menu field or drags in a menu.
   */
  function render(force = true) {
    const act = root.activeElement;
    if (!force && act && (isTyping(act) || (S.pointerDown && act.tagName === 'INPUT'))) {
      S.dirty = true;
      return;
    }
    S.dirty = false;
    for (const fn of S.cleanups ?? []) {
      try {
        fn();
      } catch {
        // the menu is going away anyway
      }
    }
    S.cleanups = [];
    applyTheme();
    updaters = new Map();
    readers.length = 0;
    actionBtns.length = 0;
    copyUi = null;
    const scroll = new Map([...layer.querySelectorAll('.menu')].map((m) => [m.getAttribute('data-menu'), m.querySelector('.body')?.scrollTop ?? 0]));
    layer.replaceChildren();
    let focusF = [];
    // menus that are no longer available close themselves
    for (const id of [...S.open.keys()]) {
      if (menuById(id)) continue;
      // the thing whose menu was open is gone (an undo, the game): the line by the bar says so
      if (id === 'object' && S.objMenu?.name && S.edit) say(`${S.objMenu.name} is no longer in the game`);
      closeQuiet(id);
    }
    const modal = S.order.some((id) => isModal(id) && menuById(id)?.at === 'center');
    if (modal) {
      const scrim = h('div', { class: 'scrim' });
      scrim.addEventListener('click', () => {
        const top = [...S.order].reverse().find((id) => menuById(id)?.at === 'center');
        if (top) ui.close(top);
      });
      layer.append(scrim);
    }
    for (const id of S.order) {
      const m = menuById(id);
      if (!m) continue;
      F = [];
      const el = menuEl(m);
      layer.append(el);
      const b = el.querySelector('.body');
      if (b && scroll.has(id)) b.scrollTop = scroll.get(id);
      fitPointer(el, S.open.get(id) ?? {}, id);
      if (el.classList.contains('moved')) fitMoved(el);
      if (id === 'object') cueMore(b);
      S.Fs.set(id, F);
      if (id === S.focus) focusF = F;
    }
    for (const id of [...S.Fs.keys()]) if (!S.open.has(id)) S.Fs.delete(id);
    F = focusF;
    drawLauncher();
    paintFocus();
    readNow();
    paintCopy();
    if (S.edit) placeBar();
  }
  function fitMoved(menu) {
    const band = safeArea();
    const spot = loadPos('menu:' + menu.dataset.menu);
    const x = spot ? spot.x * win.innerWidth : menu.offsetLeft;
    const y = spot ? spot.y * win.innerHeight : menu.offsetTop;
    menu.style.left = Math.max(4, Math.min(x, win.innerWidth - menu.offsetWidth - 4)) + 'px';
    menu.style.top = Math.max(band.top + 4, Math.min(y, win.innerHeight - band.bottom - menu.offsetHeight - 4)) + 'px';
  }
  function refit() {
    for (const menu of layer.querySelectorAll('.menu.moved')) fitMoved(menu);
    if (S.edit && ebar) {
      placeBar();
      fitPalette();
    }
  }
  win.addEventListener('resize', refit);
  /**
   * A menu beside the pointer stays on screen: measured once drawn, and above the pointer when there is no room below.
   * The menu of the selected thing (Edit mode) leaves the thing and its handles in view: 12 px to the right of them, to
   * their left when the right has no room, and under them (or over them) when neither side has; it stays inside the
   * bands the game keeps and off the Edit bar. On a narrow viewport, and when none of the four places clears the
   * thing, it docks along an edge instead.
   */
  function fitPointer(el, entry, id) {
    if (el.classList.contains('dock')) {
      fitDock(el);
      return;
    }
    if (!el.classList.contains('at-pointer') || entry.y === undefined) return;
    const vw = win.innerWidth || 800;
    const vh = win.innerHeight || 600;
    const wid = el.offsetWidth || 0;
    const hgt = el.offsetHeight || 0;
    const box = S.edit && id === 'object' && S.objMenu?.id === S.edit.sel ? reachOf(selOutline()) : null;
    if (box) {
      // the room a column has from top to bottom: inside the bands the game keeps, and clear of the Edit bar when
      // the two would share the column
      const band = safeArea();
      const bar = ebar && ebar.offsetWidth ? ebar.getBoundingClientRect() : null;
      const span = (left) => {
        let lo = 8 + band.top;
        let hi = vh - 8 - band.bottom;
        if (bar && left < bar.right + 8 && left + wid > bar.left - 8) {
          if (bar.top + bar.bottom > vh) hi = Math.min(hi, bar.top - 8);
          else lo = Math.max(lo, bar.bottom + 8);
        }
        return { lo, hi };
      };
      let spot = null;
      const side = box.right + 12 + wid <= vw - 8 ? box.right + 12 : box.left - 12 - wid >= 8 ? box.left - 12 - wid : null;
      if (side !== null) {
        const { lo, hi } = span(side);
        spot = { left: side, top: Math.max(lo, Math.min(box.top, hi - hgt)) };
      } else {
        const left = Math.max(8, Math.min((box.left + box.right - wid) / 2, vw - wid - 8));
        const { lo, hi } = span(left);
        if (box.bottom + 12 + hgt <= hi) spot = { left, top: box.bottom + 12 };
        else if (box.top - 12 - hgt >= lo) spot = { left, top: box.top - 12 - hgt };
      }
      if (!spot) {
        // no place beside, under or over the thing clears it: the menu docks along an edge
        el.className = 'menu dock';
        el.style.left = '';
        el.style.top = '';
        fitDock(el);
        return;
      }
      el.style.left = `${spot.left}px`;
      el.style.top = `${spot.top}px`;
      // outlined in the colour of the selection's box; Edit mode draws a line between the two (editFrame)
      el.classList.add('tied');
      return;
    }
    let top = entry.y + 12;
    if (top + hgt > vh - 8) top = entry.y - hgt - 12;
    el.style.top = `${Math.max(8, Math.min(top, vh - hgt - 8))}px`;
  }
  /**
   * A menu body that holds more rows than show fades out at its lower edge until it is scrolled to its end; a docked
   * menu shows a mark under its rows instead.
   */
  function cueMore(body) {
    if (!body) return;
    const mark = () => body.parentElement.classList.toggle('more', body.classList.toggle('more', body.scrollHeight - body.scrollTop - body.clientHeight > 2));
    body.addEventListener('scroll', mark, { passive: true });
    mark();
  }
  /**
   * The docked object menu: along the bottom edge, or the top edge when its thing leaves more room there; as tall as
   * its rows, at most 55% of the page, and short of the thing and its handles while that leaves it its head and two
   * rows. When rows are left over it ends where a row ends, marks that more follow, and scrolls inside.
   */
  function fitDock(el) {
    const vh = win.innerHeight || 600;
    const band = safeArea();
    const reach = reachOf(S.edit && S.objMenu?.id === S.edit.sel ? selOutline() : null);
    const above = reach ? reach.top - 12 - (8 + band.top) : 0;
    const below = reach ? vh - 8 - band.bottom - (reach.bottom + 12) : Infinity;
    el.dataset.edge = above > below ? 'top' : 'bottom';
    // where each row ends, measured from the menu's top edge as if nothing were scrolled
    const body = el.querySelector('.body');
    const y0 = el.getBoundingClientRect().top;
    const ends = body ? [...new Set([...body.querySelectorAll(':scope > *, .oacts > *, .gb > *, .std > *')].map((row) => Math.round(row.getBoundingClientRect().bottom - y0 + body.scrollTop)))].sort((a, b) => a - b) : [];
    const least = (ends[1] ?? ends[0] ?? 106) + 22;
    const cap = Math.min(0.55 * vh, Math.max(least, above, below));
    const all = body ? body.offsetTop + body.scrollHeight : 0;
    const cut = all > cap ? ends.filter((y) => y + 22 <= cap).pop() ?? ends[0] : null;
    // 22 px under the last row in view: the line that says more rows follow
    el.style.maxHeight = `${Math.round(cut ? cut + 22 : cap)}px`;
  }
  function drawLauncher() {
    const D = desc();
    if (!D?.launcher || (production && !D.launcher.ship)) return;
    const b = h('button', { class: `launcher ${D.launcher.at}`, type: 'button', 'aria-label': 'Editor', title: 'Editor: tap for menus, hold for Edit mode' });
    b.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';
    let timer = 0;
    let held = false;
    b.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.isPrimary === false) return;
      b.setPointerCapture?.(ev.pointerId);
      held = false;
      timer = win.setTimeout(() => {
        if (!b.isConnected) return;
        held = true;
        if (typeof ui.startEditing === 'function') ui.startEditing();
      }, 500);
    });
    const up = () => {
      win.clearTimeout(timer);
      if (held) return;
      const list = menus();
      const first = list.find((x) => x.id === 'tweaks') ?? list[0];
      if (first) ui.toggle(first.id);
    };
    b.addEventListener('pointerup', () => win.clearTimeout(timer));
    b.addEventListener('click', up);
    b.addEventListener('pointercancel', () => win.clearTimeout(timer));
    layer.append(b);
  }
  function readNow() {
    if (!readers.length) return;
    let vals = {};
    try {
      vals = core.readouts() ?? {};
    } catch {
      vals = {};
    }
    for (const r of readers) {
      const v = vals[r.name];
      r.el.textContent = typeof v === 'number' ? fmt(v) : short(v ?? '–');
    }
  }
  /** Pausing menus and Edit mode share one hold: the game resumes when the last lets go (unless it was paused before). */
  function holdPause(token) {
    if (!opts.setPaused) return;
    if (!S.pausedBy.size) {
      S.pauseWasOn = Boolean(opts.paused && opts.paused());
      if (!S.pauseWasOn) opts.setPaused(true);
    }
    S.pausedBy.add(token);
  }
  function releasePause(token) {
    if (S.pausedBy.delete(token) && !S.pausedBy.size && !S.pauseWasOn && opts.setPaused) opts.setPaused(false);
  }
  function closeQuiet(id) {
    if (id === 'object') S.objMenu = null;
    const was = S.open.has(id);
    S.open.delete(id);
    if (was) safe(() => core.merged.panels[id]?.onClose?.());
    S.order = S.order.filter((x) => x !== id);
    if (S.focus === id) S.focus = S.order.length ? S.order[S.order.length - 1] : null;
    releasePause(id);
  }

  // --- input ----------------------------------------------------------------------------------------------

  const devKeys = () => !production && opts.devKeys !== false && desc()?.devKeys !== false;
  function toolbarKey(ev, target) {
    if (!ebar || S.edit?.bar.mode !== 'kit') return false;
    const pop = ebar.querySelector('.epop');
    if (!pop && !ebar.contains(target) && (ev.key !== 'Tab' || S.focus)) return false;
    const list = [...(pop || ebar).querySelectorAll('button:not(:disabled)')];
    if (!list.length) return false;
    const at = list.indexOf(target);
    let next = 0;
    if (ev.key === 'Escape' && pop) {
      editBack();
      ebar.querySelector('.add')?.focus();
      return true;
    }
    if (at >= 0 && ['Enter', ' '].includes(ev.key)) {
      if (!ev.repeat) list[at].click();
      return true;
    }
    if (ev.key === 'End') next = list.length - 1;
    else if (ev.key === 'Tab' || ev.key.startsWith('Arrow')) {
      const reverse = ev.shiftKey || ['ArrowLeft', 'ArrowUp'].includes(ev.key);
      next = at === -1 ? (reverse ? list.length - 1 : 0) : (at + list.length + (reverse ? -1 : 1)) % list.length;
    } else if (ev.key !== 'Home') return Boolean(pop);
    list[next].focus({ preventScroll: true });
    list[next].scrollIntoView({ block: 'nearest' });
    return true;
  }
  function onKeyDown(ev) {
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [ev.target];
    const inside = path.includes(host);
    const typingInside = inside && isTyping(path[0]);
    // Keep auto-repeat from crossing back into the game when this press closed the UI.
    if (!ui.taken() && ev.repeat && S.ateKeys.has(ev.code)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      return;
    }
    if (ui.taken()) {
      if (typingInside) {
        if (!ev.repeat) S.ateKeys.add(ev.code);
        if (ev.isComposing) return;
        if (ev.key === 'Tab') {
          const row = path[0].closest('.row');
          const group = row ? [...row.querySelectorAll('input, textarea, select')] : [];
          const d = ev.shiftKey ? -1 : 1;
          const next = group[group.indexOf(path[0]) + d];
          if (next && !next.hidden && group.includes(path[0])) next.focus();
          else {
            const at = F.findIndex((f) => f.el.contains(path[0]));
            path[0].blur();
            if (at >= 0) S.fIdx = at;
            S.ring = true;
            moveFocus(d);
          }
          ev.preventDefault();
          ev.stopImmediatePropagation();
          return;
        }
        // the field gets the key; the host stops it from reaching the game. From the search box, down goes to the results.
        if ((ev.key === 'ArrowDown' || ev.key === 'Enter') && path[0].classList?.contains('search')) {
          const at = F.findIndex((f) => f.el === path[0]);
          path[0].blur();
          S.fIdx = at + 1;
          setRing(true);
          ev.preventDefault();
          ev.stopImmediatePropagation();
          return;
        }
        if (ev.key === 'Escape') {
          // in an item's form Esc closes the form only; elsewhere the field lets go
          if (ev.repeat) ev.preventDefault();
          else if (path[0].closest('.manual')) {
            path[0].closest('.manual').remove();
            setRing(true);
          }
          else if (path[0].classList.contains('search')) S.search ? clearSearch() : ui.close('tweaks');
          else if (S.objMenu?.form && path[0].closest?.('.pform')) closeForm();
          else path[0].blur?.();
          ev.preventDefault();
          ev.stopImmediatePropagation();
        }
        return;
      }
      // keys the UI never uses go on to the game and the browser: F-keys (the window's F2, F4, F8, F9; F5, F11) and
      // Ctrl / Meta / Alt combinations (except Edit mode's own)
      const menuFocus = Boolean(S.focus && S.open.has(S.focus));
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Home') {
        if (menuFocus) {
          savePos('menu:' + S.focus, null);
          render();
          setRing(true);
        } else if (S.edit) {
          S.edit.bar.user = null;
          savePos('editbar', null);
          refit();
        }
        ev.preventDefault();
        ev.stopImmediatePropagation();
        return;
      }
      if (S.edit && !ev.altKey && !ev.ctrlKey && !ev.metaKey && !/^F\d+$/.test(ev.key) && toolbarKey(ev, path[0])) {
        S.ateKeys.add(ev.code);
        ev.preventDefault();
        ev.stopImmediatePropagation();
        return;
      }
      // undo, redo and duplicate also work while the object menu has the keys
      const editCombo = (!menuFocus || S.focus === 'object') && S.edit && (ev.ctrlKey || ev.metaKey) && ['KeyZ', 'KeyY', 'KeyD'].includes(ev.code);
      if (ev.code === 'F10' && devKeys()) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (!ev.repeat) {
          if (menuFocus) ui.close(S.focus);
          else if (hasTweaks()) ui.toggle('tweaks');
        }
        return;
      }
      if (ev.code === 'F8' && S.edit && devKeys() && !desc()?.surfaces?.panel) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (!ev.repeat) stopEditing();
        return;
      }
      const toggler = menus().find((m) => m.open?.key && m.open.key === ev.code);
      if (toggler && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (!ev.repeat) ui.toggle(toggler.id);
        return;
      }
      if (/^F\d+$/.test(ev.key) || ((ev.ctrlKey || ev.metaKey || ev.altKey) && !editCombo)) return;
      if (!ev.repeat) S.ateKeys.add(ev.code);
      if (menuFocus && !editCombo) navKey(ev);
      else if (S.edit) editKey(ev);
      ev.preventDefault();
      ev.stopImmediatePropagation();
      return;
    }
    if (isTyping(path[0])) return;
    if (ev.code === 'F10' && devKeys()) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!ev.repeat) {
        if (hasTweaks()) ui.toggle('tweaks');
        // in the Play window F10 opens nothing: the knobs are in its side panel, and a menu has its own key
        else if (menus().length && !framedByPlay()) ui.toggle(menus()[0].id);
      }
      return;
    }
    // in the window, F8 is the window's Edit mode
    if (ev.code === 'F8' && devKeys() && !desc()?.surfaces?.panel && typeof ui.startEditing === 'function') {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!ev.repeat) ui.startEditing();
      return;
    }
    for (const m of menus()) {
      if (m.open?.key && m.open.key === ev.code) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (!ev.repeat) {
          setRing(true);
          ui.toggle(m.id);
        }
        return;
      }
    }
  }
  // only the key-ups of keys the UI took: a key held down before a menu opened is released in the game too
  function onKeyUp(ev) {
    if (S.ateKeys.delete(ev.code)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }
  }
  function navKey(ev) {
    const k = ev.key;
    if (k === 'Escape') {
      if (!ev.repeat) ui.close(S.focus);
      return;
    }
    setRing(true);
    if (k === 'ArrowDown' || (k === 'Tab' && !ev.shiftKey)) moveFocus(1);
    else if (k === 'ArrowUp' || (k === 'Tab' && ev.shiftKey)) moveFocus(-1);
    else if (k === 'Home' || k === 'End') moveFocus((k === 'Home' ? 0 : F.length - 1) - S.fIdx);
    else if (k === 'ArrowLeft' || k === 'ArrowRight') F[S.fIdx]?.adjust?.(k === 'ArrowRight' ? 1 : -1);
    else if ((k === 'Enter' || k === ' ') && !ev.repeat) F[S.fIdx]?.activate?.();
    else if (k === 'Delete' && !ev.repeat) F[S.fIdx]?.reset?.();
  }
  // Pointer capture on drags and the scrim's click keep the final release on this side of the shadow boundary.
  for (const type of ['keydown', 'keyup', 'keypress', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click', 'contextmenu', 'touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'mouseup']) host.addEventListener(type, (ev) => ev.stopPropagation());
  // a click on the game itself gives the keys back (a modal menu keeps them)
  function onPointerDown(ev) {
    if (Number.isFinite(ev.clientX) && Number.isFinite(ev.clientY)) S.lastPointer = { x: ev.clientX, y: ev.clientY };
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [ev.target];
    if (path.includes(host)) {
      setRing(false);
      return;
    }
    if (S.focus && !isModal(S.focus)) {
      S.focus = null;
      paintFocus();
    }
  }
  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('keyup', onKeyUp, true);
  win.addEventListener('pointerdown', onPointerDown, true);
  // a redraw put off while the user typed or dragged happens when they stop
  layer.addEventListener('pointerdown', () => {
    S.pointerDown = true;
  });
  const pointerUp = () => {
    S.pointerDown = false;
    if (S.dirty) render(false);
  };
  win.addEventListener('pointerup', pointerUp, true);
  win.addEventListener('pointercancel', pointerUp, true);
  root.addEventListener('focusout', () => {
    if (S.dirty) win.setTimeout(() => S.dirty && render(false), 0);
  });

  function padButtons() {
    let pads = [];
    try {
      pads = win.navigator?.getGamepads ? [...win.navigator.getGamepads()] : [];
    } catch {
      pads = [];
    }
    const slot = pads.findIndex((x) => x && x.connected);
    const p = pads[slot];
    if (!p) return null;
    const owner = S.pad.owner;
    const index = p.index ?? slot;
    if (!owner || owner.index !== index || owner.id !== p.id || owner.mapping !== p.mapping) {
      if (owner) S.pad.rest = true;
      S.pad.owner = { index, id: p.id, mapping: p.mapping };
    }
    const pressed = p.buttons.map((b) => Boolean(b && (b.pressed || b.value > 0.5)));
    const ax = p.axes ?? [];
    if ((ax[1] ?? 0) < -0.5) pressed[12] = true;
    if ((ax[1] ?? 0) > 0.5) pressed[13] = true;
    if ((ax[0] ?? 0) < -0.5) pressed[14] = true;
    if ((ax[0] ?? 0) > 0.5) pressed[15] = true;
    return pressed;
  }
  const padIndex = (v) => (typeof v === 'number' ? v : PAD_NAMES[String(v).toLowerCase()] ?? -1);
  const disconnect = (e) => {
    if (S.pad.owner && e.gamepad?.index === S.pad.owner.index) S.pad.rest = true;
  };
  win.addEventListener('gamepaddisconnected', disconnect);
  const overlayPad = Symbol.for('game-editor.overlay-pad');
  const borrowPad = (active) => {
    if (typeof active !== 'boolean') return false;
    if (S.pad.diagnostic === active) return true;
    S.pad.diagnostic = active;
    S.pad.rest = true;
    S.pad.hold = null;
    S.padLatch = false;
    return true;
  };
  win[overlayPad] = borrowPad;
  function pollPad(t) {
    const now = padButtons();
    if (!now || S.pad.diagnostic || S.pad.rest) {
      if (!now && S.pad.prev.some(Boolean)) S.pad.rest = true;
      if (now && !S.pad.diagnostic && !now.some(Boolean)) S.pad.rest = false;
      S.padLatch = false;
      S.pad.prev = [];
      S.pad.hold = null;
      return;
    }
    const prev = S.pad.prev;
    const edge = (i) => now[i] && !prev[i];
    S.pad.prev = now;
    if (S.padLatch && !now.some(Boolean)) S.padLatch = false;
    const wasTaken = ui.taken();
    const latchIfFreed = () => {
      if (wasTaken && !ui.taken()) S.padLatch = true;
    };
    if (S.edit && !(S.focus && S.open.has(S.focus))) {
      // Edit mode with a pad: B steps back (placing, the object menu, the selection, then Edit mode), Start leaves
      if (edge(1)) editBack();
      else if (edge(9)) stopEditing();
      latchIfFreed();
      return;
    }
    // a menu's own pad button toggles it, open or closed (only declared panels have one: the tweak and object menus never)
    for (const m of gamePanels()) {
      const i = m.open?.pad !== undefined ? padIndex(m.open.pad) : -1;
      if (i >= 0 && edge(i)) {
        setRing(true);
        ui.toggle(m.id);
        latchIfFreed();
        return;
      }
    }
    if (wasTaken && S.focus) {
      if (edge(1)) {
        ui.close(S.focus);
        latchIfFreed();
        return;
      }
      if (edge(0)) {
        setRing(true);
        F[S.fIdx]?.activate?.();
        latchIfFreed();
      }
      const dirs = [[12, () => moveFocus(-1)], [13, () => moveFocus(1)], [14, () => F[S.fIdx]?.adjust?.(-1)], [15, () => F[S.fIdx]?.adjust?.(1)]];
      let held = null;
      for (const [i, fn] of dirs) {
        if (edge(i)) {
          setRing(true);
          fn();
          S.pad.hold = { i, frames: 0 };
        }
        if (now[i]) held = i;
      }
      if (held === null) S.pad.hold = null;
      else if (S.pad.hold && S.pad.hold.i === held) {
        S.pad.hold.frames += 1;
        const f = S.pad.hold.frames - REPEAT_FRAMES[0];
        if (f >= 0 && f % REPEAT_FRAMES[1] === 0) dirs.find(([i]) => i === held)[1]();
      }
    }
  }

  // --- the loop: redraw on declaration or value changes, read readouts and the pad ----------------------------

  function tick(t) {
    if (S.destroyed) return;
    S.raf = win.requestAnimationFrame(tick);
    if (core.rev !== S.rev) {
      S.rev = core.rev;
      S.vrev = core.valueRev;
      S.D = null;
      if (S.edit && !(desc()?.types ?? []).some((x) => S.edit.types.includes(x.type))) stopEditing();
      else if (S.open.size || desc()?.launcher) render(false);
    } else if (core.valueRev !== S.vrev) {
      S.vrev = core.valueRev;
      S.D = null;
      for (const k of knobs()) for (const fn of updaters.get(k.id) ?? []) fn(k.value);
      if (S.objMenu) render(false);
      else paintCopy();
    }
    if (t - S.lastRead > 250) {
      S.lastRead = t;
      readNow();
      checkActions();
      checkObject();
      paintCopy();
    }
    pollPad(t);
    if (S.edit) editFrame();
  }
  if (typeof win.requestAnimationFrame === 'function') S.raf = win.requestAnimationFrame(tick);

  // --- Edit mode in the game: the shared gizmos, a palette, undo and redo, the object menu ---------------------

  const TOOL_KEYS = { KeyQ: 'select', KeyW: 'move', KeyE: 'rotate', KeyR: 'scale' };
  /** Each tool: its id, its key, its icon, its name. */
  const TOOLS = [['select', 'Q', 'pointer', 'Select'], ['move', 'W', 'move', 'Move'], ['rotate', 'E', 'rotate', 'Rotate'], ['scale', 'R', 'resize', 'Scale']];
  const TF = ['x', 'y', 'w', 'h', 'rotation'];
  /** The gizmo is drawn on the page itself: an overlay px is a page px. */
  const gview = {
    get plane() { return desc()?.view?.plane; },
    toScreen: (w) => safe(() => core.toScreen(w)), toWorld: (q) => safe(() => core.toWorld(q)), toOv: (q) => ({ x: q.x, y: q.y }), scale: () => 1,
  };
  /**
   * The gizmo's arm for a thing: 1.2 times the shorter side of its box, never under 28 px or over 70 px, so a small
   * thing is not buried under its own arrows.
   */
  function armFor(o) {
    const c = o.corners ?? [];
    const side = c.length >= 3 ? Math.min(Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y), Math.hypot(c[2].x - c[1].x, c[2].y - c[1].y)) : Infinity;
    return Math.min(70, Math.max(28, 1.2 * side));
  }
  /**
   * The gizmo module draws and hit-tests with the lengths in its G. In a game this UI is the module's only user, so it
   * sets them for the thing at hand before each use: the arm, the ring in proportion, and the plane square (no smaller
   * than a finger can find). Line widths, arrowheads, handle boxes and the grab tolerances are not lengths of G's
   * that change here: they stay as many page px on a small thing as on a large one.
   */
  const G0 = { ...GZ.G };
  function sizeGizmo(arm) {
    const k = arm / G0.len;
    GZ.G.len = arm;
    GZ.G.ring = G0.ring * k;
    GZ.G.plane0 = Math.max(8, G0.plane0 * k);
    GZ.G.plane1 = Math.max(GZ.G.plane0 + 8, G0.plane1 * k);
  }
  let ecanvas = null;
  let ebar = null;
  /** Records of entities as they were before the first in-game edit (for Copy and Reset), and what was added. */
  const touched = new Map();
  /** The items run on things through their menus, in order (for Copy): { id, who, item, label, params }. */
  const ran = [];
  /** How many action items an object menu shows before it folds the rest. */
  const ACTIONS_SHOWN = 6;
  const typeInfo = (type) => (desc()?.types ?? []).find((t) => t.type === type) ?? null;
  const editable = (o) => Boolean(S.edit && S.edit.types.includes(o.type));
  const outlinesNow = () => (safe(() => core.outlines()) ?? []).filter(editable);
  const selOutline = () => (S.edit?.sel ? outlinesNow().find((o) => o.id === S.edit.sel) ?? null : null);
  /** A thing's box on the page ({ left, right, top, bottom }), or null. */
  function boxOf(o) {
    const pts = o ? (o.ring && o.ring.length ? o.ring : o.corners) : null;
    if (!pts || !pts.length) return null;
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }
  /** The selected thing's box on the page, or null. */
  const selBox = () => boxOf(selOutline());
  const partsFor = (o) => {
    const t = typeInfo(o.type);
    return t ? GZ.gizmoParts(S.edit.tool, t.transform, Boolean(o.locked)) : [];
  };
  /** A thing no larger than the shortest arm would lie under its own handles: its gizmo hangs from a corner of its box. */
  const hangs = (o) => armFor(o) <= 28;
  /**
   * The gizmo's frame for a thing, at the size its box asks for (a drag keeps the size, and the place, it started
   * with). For a small thing the Move and Scale handles start at the corner of its box that their arrows point away
   * from, so the thing itself stays in view; the ring of Rotate stays around its centre.
   */
  const basisFor = (o, local) => {
    const d = S.edit.drag;
    sizeGizmo(d?.arm ?? armFor(o));
    const b = GZ.gizmoBasis(o, local ?? GZ.useLocal(S.edit.tool, 'world', typeInfo(o.type)?.transform), gview);
    const box = (d?.hang ?? hangs(o)) && S.edit.tool !== 'rotate' ? boxOf(o) : null;
    if (box) b.c = { x: b.dx.x + b.dy.x >= 0 ? box.right : box.left, y: b.dx.y + b.dy.y >= 0 ? box.bottom : box.top };
    return b;
  };
  /**
   * A thing's box on the page, grown to hold its handles with the tool in hand (the arrows of Move and Scale, the ring
   * of Rotate): a menu placed beside it covers neither the thing nor a handle.
   */
  function reachOf(o) {
    const box = boxOf(o);
    if (!box || !partsFor(o).length) return box;
    const b = basisFor(o);
    const tip = (d) => ({ x: b.c.x + d.x * GZ.G.len, y: b.c.y + d.y * GZ.G.len });
    const pts = S.edit.tool === 'rotate' ? [{ x: o.center.x - GZ.G.ring, y: o.center.y - GZ.G.ring }, { x: o.center.x + GZ.G.ring, y: o.center.y + GZ.G.ring }] : [tip(b.dx), tip(b.dy)];
    // 6 px more: half an arrowhead
    return { left: Math.min(box.left, ...pts.map((q) => q.x - 6)), right: Math.max(box.right, ...pts.map((q) => q.x + 6)), top: Math.min(box.top, ...pts.map((q) => q.y - 6)), bottom: Math.max(box.bottom, ...pts.map((q) => q.y + 6)) };
  }
  /** The gizmo part of a thing under a point of the page, or null. */
  const gizmoAt = (o, p) => {
    const b = basisFor(o);
    return GZ.gizmoHit(partsFor(o), o, b, p, gview);
  };
  const resolveId = (id) => {
    let cur = id;
    for (let i = 0; i < 50 && S.edit?.alias.has(cur); i += 1) cur = S.edit.alias.get(cur);
    return cur;
  };
  const pickKeys = (rec, patch) => {
    const out = {};
    for (const k of TF) if (patch[k] !== undefined) out[k] = rec[k];
    if (patch.props) out.props = Object.fromEntries(Object.keys(patch.props).map((k) => [k, rec.props?.[k]]));
    return out;
  };
  function touch(id, rec) {
    if (!touched.has(id) && rec) touched.set(id, { base: JSON.parse(JSON.stringify(rec)), type: rec.type });
  }
  /** A thing came back under a new id (undo of a delete): what is kept about it follows. */
  function rename(old, id) {
    if (old === id) return;
    S.edit?.alias.set(old, id);
    const t = touched.get(old);
    if (t) {
      touched.delete(old);
      touched.set(id, t);
    }
    for (const r of ran) if (r.id === old) r.id = id;
  }
  /** The fields of the record `to` that differ from `now`, as a setEntity patch (read-only props left out), or null. */
  function backPatch(now, to) {
    const patch = {};
    for (const k of TF) if (num(to[k]) && Math.abs((now[k] ?? 0) - to[k]) > 1e-9) patch[k] = to[k];
    const readOnly = new Set((typeInfo(now.type)?.props ?? []).filter((x) => x.readOnly).map((x) => x.path));
    const props = Object.fromEntries(Object.entries(to.props ?? {}).filter(([k, v]) => !readOnly.has(k) && JSON.stringify(v) !== JSON.stringify(now.props?.[k])));
    if (Object.keys(props).length) patch.props = props;
    return Object.keys(patch).length ? patch : null;
  }

  function startEditing(o = {}) {
    S.D = null;
    const D = desc();
    if (!D || !D.entities) return false;
    const want = Array.isArray(o.types) ? o.types : null;
    // what the game names (a shipped builder) or every type placed in the game
    const types = (D.types ?? []).filter((t) => (want ? want.includes(t.type) && (t.placed?.game || t.ship) : t.placed?.game)).map((t) => t.type);
    if (!types.length) return false;
    const tools = (Array.isArray(o.tools) ? o.tools : TOOLS.map((x) => x[0])).filter((x) => TOOLS.some((t) => t[0] === x));
    if (S.edit) stopEditing();
    const barOpt = o.bar;
    const bar = barOpt === false ? { mode: 'none' } : barOpt && typeof barOpt.render === 'function' ? { mode: 'custom', render: barOpt.render, at: barOpt.at ?? 'auto' } : { mode: 'kit', at: (barOpt && barOpt.at) || 'auto' };
    S.edit = { bar, band: isObj(o.safeArea) ? o.safeArea : null, onDone: typeof o.onDone === 'function' ? o.onDone : null, types, tools, tool: tools.includes('move') ? 'move' : tools[0] ?? 'select', sel: null, hover: null, live: null, drag: null, place: null, undo: [], redo: [], alias: new Map(), pointer: null };
    holdPause('edit');
    takeInput();
    ecanvas = h('canvas', { class: 'ecanvas', 'aria-label': 'Edit the scene' });
    ecanvas.addEventListener('pointerdown', onEditDown);
    ecanvas.addEventListener('pointermove', onEditMove);
    ecanvas.addEventListener('pointerup', onEditUp);
    ecanvas.addEventListener('pointercancel', onEditUp);
    ecanvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const r = safe(() => core.pick({ x: ev.clientX, y: ev.clientY }, { tolerancePx: 4 }));
      const id = r && r.id && S.edit.types.includes(safe(() => core.entity(r.id))?.type) ? r.id : null;
      if (id) {
        S.edit.sel = id;
        openObjectMenu(id, { x: ev.clientX, y: ev.clientY });
      }
    });
    // the kit's bar, the game's own (drawn into a placed element), or none (the game drives Edit mode from its own UI)
    ebar = bar.mode === 'none' ? null : h('div', { class: bar.mode === 'custom' ? 'ecustom' : 'ebar', role: 'toolbar', 'aria-label': 'Edit mode' });
    if (ebar && bar.mode === 'kit') bar.user = loadPos('editbar');
    elayer.replaceChildren(...[ecanvas, ebar, h('div', { class: 'ehint', hidden: true, role: 'status' })].filter(Boolean));
    applyTheme();
    renderBar();
    render();
    return true;
  }
  function stopEditing() {
    if (!S.edit) return false;
    clearTimeout(S.edit.press);
    const done = S.edit.onDone;
    if (S.edit.bar.cleanup) safe(S.edit.bar.cleanup);
    S.edit = null;
    Object.assign(GZ.G, G0);
    S.objMenu = null;
    S.open.delete('object');
    S.order = S.order.filter((x) => x !== 'object');
    elayer.replaceChildren();
    ecanvas = null;
    ebar = null;
    releasePause('edit');
    render();
    if (done) safe(done);
    return true;
  }
  /**
   * What a thing allows, per tool: { move, rotate, scale }, each { ok, why } (why: the reason it can't, or its limits:
   * "moves on X only", "scales evenly only", "turns from -45° to 45°", "size up to 6").
   */
  function capabilities(id) {
    const rec = id ? safe(() => core.entity(id)) : null;
    const t = rec ? typeInfo(rec.type) : null;
    if (!rec || !t) return null;
    const tf = t.transform || {};
    const name = objectTitle(rec);
    if (rec.locked) {
      const why = `${name} is locked`;
      return { move: { ok: false, why }, rotate: { ok: false, why }, scale: { ok: false, why } };
    }
    const size = [tf.minSize ? `from ${GZ.fmtN(tf.minSize)}` : '', tf.maxSize ? `up to ${GZ.fmtN(tf.maxSize)}` : ''].filter(Boolean).join(' ');
    return {
      move: tf.move ? { ok: true, why: [tf.move === 'x' ? 'moves on X only' : tf.move === 'y' ? `moves on ${GZ.secondAxis(gview.plane)} only` : '', tf.bounds ? 'stays inside its area' : ''].filter(Boolean).join(', ') } : { ok: false, why: `${name} can't move` },
      rotate: tf.rotate ? { ok: true, why: Array.isArray(tf.rotateRange) ? `turns from ${tf.rotateRange[0]}° to ${tf.rotateRange[1]}°` : '' } : { ok: false, why: `${name} can't rotate` },
      scale: tf.resize ? { ok: true, why: [tf.resize === 'uniform' ? 'scales evenly only' : tf.resize === 'x' ? 'resizes on X only' : tf.resize === 'y' ? `resizes on ${GZ.secondAxis(gview.plane)} only` : '', size ? `size ${size}` : ''].filter(Boolean).join(', ') } : { ok: false, why: `${name} can't be resized` },
    };
  }
  let hintTimer = 0;
  /** The line by the bar is saying what a menu did (say): choosing another thing or tool leaves it up. */
  let hintSaid = false;
  /** A short line by the bar (null hides it). It goes after 3 seconds, unless `hold`: then it stays until the next call. */
  function showHint(text, hold = false) {
    const el = elayer.querySelector('.ehint');
    hintSaid = false;
    if (!el) return;
    win.clearTimeout(hintTimer);
    if (!text) {
      el.hidden = true;
      return;
    }
    el.textContent = text;
    el.hidden = false;
    // without a bar the line sits at the top, inside the band the game keeps
    if (!ebar) el.style.top = `${10 + safeArea().top}px`;
    placeBar();
    if (!hold) hintTimer = win.setTimeout(() => {
      el.hidden = true;
      hintSaid = false;
    }, 3000);
  }
  /** Say what an object menu did, or why it did nothing, in the line by the bar (a live region). */
  function say(text) {
    showHint(text);
    hintSaid = true;
  }
  /** Why the selected thing can't use a tool, and which tool it can use ('' when it can, or nothing is selected). */
  function whyNot(tool) {
    const E = S.edit;
    const caps = E ? capabilities(E.sel) : null;
    const cap = caps && tool !== 'select' ? caps[tool] : null;
    if (!cap || cap.ok) return '';
    // a touch screen has no keys: the line names the tool that works, not its key
    const verbs = coarse() ? { move: 'Move works on it', rotate: 'Rotate works on it', scale: 'Scale works on it' } : { move: 'W moves it', rotate: 'E turns it', scale: 'R resizes it' };
    const other = ['move', 'rotate', 'scale'].find((k) => k !== tool && caps[k].ok && E.tools.includes(k));
    return other ? `${cap.why} · ${verbs[other]}` : cap.why;
  }
  /** A short line by the bar: what the selected thing can't do with the tool in hand, and what can. True when it shows. */
  function toolHint() {
    const E = S.edit;
    const el = ebar?.parentNode?.querySelector('.ehint');
    if (!E || !el) return false;
    const why = whyNot(E.tool);
    if (!why) {
      if (!hintSaid) el.hidden = true;
      return false;
    }
    showHint(why);
    return true;
  }
  /** UI conveniences kept in this browser: where the user dragged the Edit bar or a menu (never a setting). */
  function uiKey(name) {
    return `${desc()?.storageKey || String(win.location?.pathname ?? '/')}:ui:${name}`;
  }
  function loadPos(name) {
    try {
      const v = JSON.parse(win.localStorage?.getItem(uiKey(name)) ?? 'null');
      return v && Number.isFinite(v.x) && Number.isFinite(v.y) ? { x: v.x, y: v.y } : null;
    } catch {
      return null;
    }
  }
  function savePos(name, v) {
    try {
      if (v) win.localStorage?.setItem(uiKey(name), JSON.stringify(v));
      else win.localStorage?.removeItem(uiKey(name));
    } catch {
      // storage blocked: the spot holds for this visit only
    }
  }
  const coarse = () => Boolean(win.matchMedia && win.matchMedia('(pointer: coarse)').matches);
  /** The types that can be added here (the palette). */
  const paletteTypes = () => (desc()?.types ?? []).filter((t) => S.edit && S.edit.types.includes(t.type) && t.create && t.palette !== false);
  /** Edit mode as the game's own bar sees it (bar.render and editState()). */
  function barState() {
    const E = S.edit;
    if (!E) return null;
    const rec = E.sel ? safe(() => core.entity(E.sel)) : null;
    return {
      tools: E.tools.slice(),
      tool: E.tool,
      canUndo: E.undo.length > 0,
      canRedo: E.redo.length > 0,
      palette: paletteTypes().map((t) => ({ type: t.type, label: t.label, ...(t.icon ? { icon: t.icon } : {}), ...(t.color ? { color: t.color } : {}) })),
      placing: E.place,
      selection: rec ? { id: rec.id, label: rec.label, type: rec.type, can: capabilities(rec.id) } : null,
    };
  }
  function setPlace(type) {
    const E = S.edit;
    if (!E) return false;
    E.place = type && paletteTypes().some((t) => t.type === type) ? type : null;
    E.popOpen = false;
    renderBar();
    ebar?.querySelector('.add')?.focus({ preventScroll: true });
    const what = E.place ? typeInfo(E.place)?.label ?? E.place : '';
    showHint(E.place ? (coarse() ? `Tap where the ${what} goes · tap + to stop` : `Click where the ${what} goes · Esc cancels`) : null);
    return true;
  }
  /** Where the bar sits now: the user's spot, or the edge (bottom in portrait, top in landscape) away from the selection. */
  function placeBar() {
    const E = S.edit;
    if (!E || !ebar) return;
    const vw = win.innerWidth || 800;
    const vh = win.innerHeight || 600;
    const hint = elayer.querySelector('.ehint');
    const bw = ebar.offsetWidth || 0;
    const bh = ebar.offsetHeight || 0;
    // an object menu docked along an edge: the bar takes the other edge while it is there
    const docked = layer.querySelector('.menu.dock')?.dataset.edge ?? null;
    if (E.bar.user && !docked) {
      const x = Math.max(4, Math.min(E.bar.user.x * vw, vw - bw - 4));
      const y = Math.max(4, Math.min(E.bar.user.y * vh, vh - bh - 4));
      ebar.classList.add('moved');
      ebar.dataset.side = y + bh / 2 > vh / 2 ? 'bottom' : 'top';
      ebar.style.left = `${x}px`;
      ebar.style.top = `${y}px`;
      if (hint) {
        hint.style.top = ebar.dataset.side === 'top' ? `${y + bh + 8}px` : '';
        hint.style.bottom = ebar.dataset.side === 'bottom' ? `${vh - y + 8}px` : '';
      }
      return;
    }
    ebar.classList.remove('moved');
    ebar.style.left = '';
    ebar.style.top = '';
    let side = docked ? (docked === 'top' ? 'bottom' : 'top') : E.bar.at === 'top' || E.bar.at === 'bottom' ? E.bar.at : vh > vw ? 'bottom' : 'top';
    // the bar sits 10 px inside the band the game keeps at that edge
    const band = safeArea();
    const inset = (s) => 10 + (s === 'top' ? band.top : band.bottom);
    // the selection under the bar's band: the bar takes the other edge (until the selection moves away)
    const box = docked ? null : selBox();
    if (box) {
      const x0 = (vw - bw) / 2;
      const overlaps = (s) => {
        const top = s === 'top' ? inset(s) : vh - inset(s) - bh;
        return box.bottom > top - 8 && box.top < top + bh + 8 && box.right > x0 && box.left < x0 + bw;
      };
      if (overlaps(side) && !overlaps(side === 'top' ? 'bottom' : 'top')) side = side === 'top' ? 'bottom' : 'top';
    }
    if (ebar.dataset.side !== side) ebar.dataset.side = side;
    if (hint) {
      hint.style.top = side === 'top' ? `${inset(side) + bh + 8}px` : '';
      hint.style.bottom = side === 'bottom' ? `${inset(side) + bh + 8}px` : '';
    }
  }
  function fitPalette() {
    const pop = ebar?.querySelector('.epop');
    if (!pop) return;
    const bar = ebar.getBoundingClientRect();
    const band = safeArea();
    const above = bar.top - band.top - 16;
    const below = win.innerHeight - bar.bottom - band.bottom - 16;
    const up = above > below;
    pop.style.top = up ? 'auto' : 'calc(100% + 8px)';
    pop.style.bottom = up ? 'calc(100% + 8px)' : 'auto';
    pop.style.maxHeight = Math.max(32, up ? above : below) + 'px';
    pop.style.transform = '';
    const box = pop.getBoundingClientRect();
    const dx = Math.max(8 - box.left, Math.min(0, win.innerWidth - 8 - box.right));
    if (dx) pop.style.transform = `translateX(${dx}px)`;
  }
  /** The grip drags the bar anywhere; the spot is kept in this browser; a double-click puts it back on its edge. */
  function grip() {
    const g = h('span', { class: 'grip', title: 'Drag to move. Double-click or press Ctrl+Home to restore its edge.', 'aria-hidden': 'true' }, icon('grip'));
    g.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.isPrimary === false) return;
      ev.preventDefault();
      g.setPointerCapture?.(ev.pointerId);
      const r = ebar.getBoundingClientRect();
      const dx = ev.clientX - r.left;
      const dy = ev.clientY - r.top;
      const move = (e) => {
        S.edit.bar.user = { x: (e.clientX - dx) / (win.innerWidth || 800), y: (e.clientY - dy) / (win.innerHeight || 600) };
        placeBar();
      };
      const up = () => {
        g.removeEventListener('pointermove', move);
        g.removeEventListener('pointerup', up);
        g.removeEventListener('pointercancel', up);
        if (S.edit) savePos('editbar', S.edit.bar.user);
      };
      g.addEventListener('pointermove', move);
      g.addEventListener('pointerup', up);
      g.addEventListener('pointercancel', up);
    });
    g.addEventListener('dblclick', () => {
      S.edit.bar.user = null;
      savePos('editbar', null);
      placeBar();
    });
    return g;
  }
  function renderBar() {
    const E = S.edit;
    if (!E || !ebar) return;
    // the game draws its own bar: it gets the state and the functions, the kit places it
    if (E.bar.mode === 'custom') {
      if (E.bar.cleanup) safe(E.bar.cleanup);
      ebar.replaceChildren();
      const ctx = { ...barState(), setTool, undo, redo, place: setPlace, done: stopEditing, theme: theme(), document: doc };
      const out = safe(() => E.bar.render(ebar, ctx));
      E.bar.cleanup = typeof out === 'function' ? out : null;
      placeBar();
      return;
    }
    const caps = capabilities(E.sel);
    ebar.classList.toggle('coarse', coarse());
    const kids = [grip()];
    const tools = TOOLS.filter(([id]) => E.tools.includes(id));
    if (tools.length > 1) {
      for (const [id, key, sign, label] of tools) {
        // a tool the selected thing can't use stays pickable (for the next selection) and dims; picking it says why it
        // does nothing in the line by the bar (a touch screen shows no tooltip)
        const cap = caps && id !== 'select' ? caps[id] : null;
        const tip = `${label} (${key})${cap && cap.why ? ` · ${cap.why}` : ''}`;
        const cant = Boolean(cap && !cap.ok);
        const b = h('button', { class: cant ? 'tool cant' : 'tool', type: 'button', 'aria-pressed': String(E.tool === id), 'aria-disabled': cant ? 'true' : null, title: tip, 'aria-label': tip, on: { click: () => setTool(id) } }, icon(sign), h('span', { class: 'k', text: key }));
        if (cant) {
          b.addEventListener('focus', () => showHint(whyNot(id), true));
          b.addEventListener('blur', () => {
            if (!toolHint()) showHint(null);
          });
          // under a mouse the reason shows by the bar at once, stays while the pointer rests on the tool, and goes when it leaves
          b.addEventListener('pointerenter', (ev) => {
            if (ev.pointerType === 'mouse') showHint(whyNot(id), true);
          });
          b.addEventListener('pointerleave', (ev) => {
            if (ev.pointerType === 'mouse' && !toolHint()) showHint(null);
          });
        }
        kids.push(b);
      }
    }
    const palette = paletteTypes();
    if (palette.length) {
      // one + button opens the palette (the bar stays short on a phone)
      kids.push(h('span', { class: 'esep' }));
      const placing = E.place ? typeInfo(E.place) : null;
      const add = h('button', { class: placing ? 'tool add placing' : 'tool add', type: 'button', 'aria-expanded': String(Boolean(E.popOpen)), title: placing ? `Placing: ${placing.label} · click where it goes (click to stop)` : 'Add a thing', 'aria-label': placing ? `Placing: ${placing.label}` : 'Add a thing' }, icon('plus'));
      add.setAttribute('aria-haspopup', 'menu');
      add.addEventListener('click', () => {
        if (E.place) return setPlace(null);
        E.popOpen = !E.popOpen;
        renderBar();
        ebar.querySelector(E.popOpen ? '.epop button' : '.add')?.focus({ preventScroll: true });
      });
      // the popover sits beside the button, not in it (a click in it must not also toggle the button)
      const wrap = h('span', { class: 'addwrap' }, add);
      if (E.popOpen) wrap.append(h('div', { class: 'epop', role: 'menu' }, palette.map((t) => h('button', { type: 'button', role: 'menuitem', on: { click: () => setPlace(t.type) } }, h('span', { class: 'sw8', style: t.color ? `--c:${t.color};--i:${inkOn(t.color)}` : null, text: t.icon || '' }), t.label))));
      kids.push(wrap);
    }
    kids.push(h('span', { class: 'esep' }));
    kids.push(h('span', { class: 'acts' },
      h('button', { class: 'tool', type: 'button', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', disabled: E.undo.length ? null : true, on: { click: undo } }, icon('undo')),
      h('button', { class: 'tool', type: 'button', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo', disabled: E.redo.length ? null : true, on: { click: redo } }, icon('redo')),
      h('button', { class: 'btn primary', type: 'button', text: 'Done', title: 'Leave Edit mode (Esc)', on: { click: stopEditing } })));
    const focused = ebar.contains(root.activeElement) ? [...ebar.querySelectorAll('button')].indexOf(root.activeElement) : -1;
    ebar.replaceChildren(...kids);
    // too wide for one row (a phone held upright): two deliberate rows, the tools above undo, redo and Done
    ebar.classList.remove('two');
    if (ebar.scrollWidth > ebar.clientWidth + 1) ebar.classList.add('two');
    placeBar();
    fitPalette();
    if (focused >= 0) ebar.querySelectorAll('button')[focused]?.focus({ preventScroll: true });
  }
  function setTool(id) {
    if (!S.edit || !S.edit.tools.includes(id)) return;
    S.edit.tool = id;
    renderBar();
    toolHint();
  }
  function pushUndo(step) {
    const E = S.edit;
    // slider drags in the object menu: one step per prop while it keeps changing
    const last = E.undo[E.undo.length - 1];
    if (step.merge && last && last.merge === step.merge && performance.now() - last.at < 800) {
      last.after = step.after;
      last.at = performance.now();
    } else {
      E.undo.push({ ...step, at: performance.now() });
      if (E.undo.length > 100) E.undo.shift();
    }
    E.redo = [];
    renderBar();
  }
  /** Take a step back or forward again. False: the step could not be taken and is dropped (an item refused on redo). */
  function applyStep(step, dir) {
    if (step.kind === 'item') return dir === 'undo' ? undoItem(step) : redoItem(step);
    if (step.kind === 'set') safe(() => core.setEntity(resolveId(step.id), dir === 'undo' ? step.before : step.after));
    else if ((step.kind === 'create') === (dir === 'undo')) safe(() => core.remove(resolveId(step.id)));
    else {
      const old = resolveId(step.id);
      const r = safe(() => core.recreate(step.record));
      // Copy compares the restored thing with how it started, not as a deletion plus nothing
      if (r && r.ok) rename(old, r.id);
    }
    return true;
  }
  function undo() {
    const E = S.edit;
    const st = E?.undo.pop();
    if (!st) return;
    if (applyStep(st, 'undo')) E.redo.push(st);
    renderBar();
  }
  function redo() {
    const E = S.edit;
    const st = E?.redo.pop();
    if (!st) return;
    if (applyStep(st, 'redo')) E.undo.push(st);
    renderBar();
  }
  /** Keep what an item run touched (Copy and Reset compare with it) and the run itself. */
  function noteRun(id, r, run) {
    touch(id, r.before);
    for (const a of r.added) if (!touched.has(a.id)) touched.set(a.id, { base: null, type: a.type, added: true });
    for (const x of r.removed) touch(x.id, x);
    ran.push(run);
  }
  /**
   * Run an action item of a thing's type on it: one undo step and one line of Copy. A refusal says why in the line by
   * the bar; what a refused item changed on the thing before it threw is one undo step, and Reset and Copy see it.
   * True when it ran.
   */
  function runItem(id, it, params) {
    const was = safe(() => core.entity(id));
    const r = safe(() => core.runItem(id, it.id, params));
    if (!r || !r.ok) {
      // an item that changed the thing and then threw: the change is in the game, so it is kept as an edit
      const now = was ? safe(() => core.entity(id)) : null;
      const back = now ? backPatch(now, was) : null;
      if (back) {
        touch(id, was);
        if (S.edit) pushUndo({ kind: 'set', id, before: back, after: pickKeys(now, back) });
      }
      say(`${it.label}: refused${r?.error ? ` · ${r.error}` : ''}`);
      return false;
    }
    const name = objectName(r.before);
    noteRun(id, r, { id, who: `${typeInfo(r.before.type)?.label ?? r.before.type} ${id} "${r.before.label}"`, item: it.id, label: it.label, name, params });
    if (S.edit) {
      pushUndo({ kind: 'item', id, item: it.id, params, before: r.before, added: r.added.map((a) => a.id), run: ran[ran.length - 1] });
      if (!r.entity && S.edit.sel === id) S.edit.sel = null;
    }
    if (r.entity) say(r.whilePaused ? `${it.label} · ${name}` : `${it.label} runs when the game plays`);
    return true;
  }
  /**
   * Undo an item run: the thing itself goes back to how it was (made again when the item removed it) and the things
   * the item added go. What the item did elsewhere stays, and the line by the bar says so.
   */
  function undoItem(step) {
    const id = resolveId(step.id);
    const now = safe(() => core.entity(id));
    safe(() => core.batch(() => {
      if (now) {
        const patch = backPatch(now, step.before);
        if (patch) core.setEntity(id, patch);
      } else {
        const r = core.recreate(step.before);
        if (r && r.ok) rename(id, r.id);
      }
      for (const a of step.added) core.remove(resolveId(a));
    }));
    const at = ran.indexOf(step.run);
    if (at >= 0) ran.splice(at, 1);
    say(`Undid ${step.run.label} on ${step.run.name} (the object itself)`);
    return true;
  }
  /** Redo an item run: the item runs again with the same params; refused, the step is dropped. */
  function redoItem(step) {
    const id = resolveId(step.id);
    const r = safe(() => core.runItem(id, step.item, step.params));
    if (!r || !r.ok) {
      say(`${step.run.label}: refused${r?.error ? ` · ${r.error}` : ''}`);
      return false;
    }
    step.run.id = id;
    noteRun(id, r, step.run);
    step.before = r.before;
    step.added = r.added.map((a) => a.id);
    if (!r.entity && S.edit.sel === id) S.edit.sel = null;
    say(`${step.run.label} · ${step.run.name}`);
    return true;
  }
  /** Put a thing back as it was before its first edit of this session: its place, size, turn and props. One undo step. */
  function resetObject(id) {
    const t = touched.get(id);
    const now = safe(() => core.entity(id));
    const patch = t && !t.added && now ? backPatch(now, t.base) : null;
    if (!patch) return;
    const r = safe(() => core.setEntity(id, patch));
    if (!r || !r.ok) {
      say(`Reset: refused${r?.error ? ` · ${r.error}` : ''}`);
      return;
    }
    if (S.edit) pushUndo({ kind: 'set', id, before: pickKeys(now, patch), after: pickKeys(r.entity ?? t.base, patch) });
    say(`Reset · ${objectName(now)}`);
  }
  /** Copy one thing's lines of the Copy note (what was run on it, what changed on it) for the user's agent. */
  async function copyObject(id) {
    const body = entityChanges(id);
    if (!body) return;
    const menu = layer.querySelector('[data-menu="object"]');
    const text = noteOf(body);
    const ok = await toClipboard(text);
    if (!ok) manualCopy(menu, text);
    say(ok ? 'Copied: paste it to your agent' : 'Copy failed');
  }
  /** A locked thing is selected and looked at, never changed: Delete and Duplicate say so (true when it is locked). */
  function lockedSays(rec) {
    if (rec?.locked) say(`${objectName(rec)} is locked`);
    return Boolean(rec?.locked);
  }
  function removeSel() {
    const E = S.edit;
    const id = E.sel;
    const rec = safe(() => core.entity(id));
    if (!rec || lockedSays(rec)) return;
    const r = safe(() => core.remove(id));
    if (!r || !r.ok) return;
    touch(id, rec);
    pushUndo({ kind: 'remove', id, record: rec });
    E.sel = null;
    if (S.objMenu) ui.close('object');
  }
  function duplicateSel() {
    const E = S.edit;
    if (lockedSays(safe(() => core.entity(E.sel)))) return;
    const r = safe(() => core.duplicate(E.sel));
    if (!r || !r.ok) return;
    touched.set(r.id, { base: null, type: r.entity?.type, added: true });
    pushUndo({ kind: 'create', id: r.id, record: r.entity });
    E.sel = r.id;
  }
  /**
   * Open a thing's menu beside it (docked along an edge on a narrow viewport). The keys stay with Edit mode unless
   * `focus`: then they go to the menu's first row that can be used. In a development build framed by the Play window
   * nothing opens for a type that does not ship: the window draws that menu.
   */
  function openObjectMenu(id, at, focus = false) {
    const rec = safe(() => core.entity(id));
    if (!rec) return;
    if (!production && framedByPlay() && !typeInfo(rec.type)?.ship) return;
    S.objMenu = { id, name: objectName(rec) };
    openPanel('object', { ...(at ?? {}), focus });
    if (!focus) return;
    S.fIdx = Math.max(0, F.findIndex((f) => !f.off));
    setRing(true);
  }
  /** Close the form of an item that asks for params. */
  function closeForm() {
    if (!S.objMenu) return;
    const id = S.objMenu.form;
    S.objMenu.form = null;
    S.objMenu.vals = {};
    render();
    const at = F.findIndex((f) => f.el.dataset.item === id);
    if (at >= 0) {
      S.fIdx = at;
      F[at].el.focus({ preventScroll: true });
      setRing(true);
    }
  }
  /** An open object menu follows what its items allow right now, and closes when its thing is gone. */
  function checkObject() {
    const m = S.objMenu;
    if (!m) return;
    const legal = typeof core.itemsLegal === 'function' ? safe(() => core.itemsLegal(m.id)) : {};
    if (legal === null || JSON.stringify(legal ?? {}) !== m.legal) render(false);
  }
  /** Whether a fold of the object menu is open: as the user left it (kept in this browser), else `open`. */
  function foldOpen(name, open) {
    if (S.groups.has(name)) return S.groups.get(name);
    try {
      const v = win.localStorage?.getItem(uiKey(name));
      return v === '1' ? true : v === '0' ? false : open;
    } catch {
      return open;
    }
  }
  /** A fold of the object menu: its head (a label and a count) and, while open, its rows. */
  function fold(name, label, count, rows) {
    const open = foldOpen(name, false);
    const grp = h('div', { class: 'grp fold', 'data-open': String(open) });
    const head = h('button', { class: 'gh', type: 'button', 'aria-expanded': String(open) }, icon('right'), label, h('span', { class: 'n', text: count }));
    const toggle = () => {
      S.groups.set(name, !open);
      try {
        win.localStorage?.setItem(uiKey(name), open ? '0' : '1');
      } catch {
        // storage blocked: the fold holds for this visit only
      }
      render();
    };
    head.addEventListener('click', toggle);
    F.push({ el: head, activate: toggle });
    grp.append(head);
    if (open) grp.append(h('div', { class: 'gb' }, rows()));
    return grp;
  }
  /**
   * The object menu, top to bottom: the type's action items (a disabled one says why), its value rows, its other
   * props in a fold (or the panel the type names, in their place), then what every object gets: Duplicate, Reset,
   * Copy changes and Delete. A type without items shows every prop, open.
   */
  function objectBody() {
    const id = S.objMenu?.id;
    const rec = id ? safe(() => core.entity(id)) : null;
    if (!rec) return [h('div', { class: 'empty', text: 'This object is no longer in the game.' })];
    const t = typeInfo(rec.type);
    const items = t?.items ?? [];
    const actions = items.filter((it) => typeof it.id === 'string');
    const legal = (typeof core.itemsLegal === 'function' ? safe(() => core.itemsLegal(id)) : null) ?? {};
    S.objMenu.legal = JSON.stringify(legal);
    const parts = [];

    // the declared actions: ungrouped ones first, then each group under its heading, what destroys last in its group
    const hints = actions.length <= 4;
    const actionRow = (it) => {
      const why = legal[it.id] === undefined || legal[it.id] === true ? '' : String(legal[it.id]);
      const under = why || (hints ? it.hint : '');
      const sub = under ? h('small', { id: why ? `why-${it.id}` : null, text: under }) : null;
      const b = h('button', { class: it.danger ? 'oact danger' : 'oact', type: 'button', 'data-item': it.id, 'aria-disabled': why ? 'true' : null, 'aria-describedby': why ? `why-${it.id}` : null, title: why || it.hint || null },
        it.danger ? icon('alert') : icon('bolt'),
        h('span', null, h('b', { text: it.params ? `${it.label}…` : it.label }), sub),
        it.whilePaused === false ? h('span', { class: 'kind', text: 'on Play', title: 'What it does shows when the game runs again' }) : null);
      const press = () => {
        if (why) say(why);
        else if (it.params) {
          S.objMenu.form = S.objMenu.form === it.id ? null : it.id;
          render();
          root.querySelector('.pform input')?.focus();
          root.querySelector('.pform')?.scrollIntoView?.({ block: 'nearest' });
        } else runItem(id, it, {});
      };
      b.addEventListener('click', press);
      F.push({ el: b, activate: press, off: Boolean(why) });
      if (why || !it.params || S.objMenu.form !== it.id) return b;
      // the item asks for params: one field each, under its row
      const vals = (S.objMenu.vals ??= {});
      const run = () => {
        if (runItem(id, it, Object.fromEntries(Object.keys(it.params).map((k) => [k, vals[k] ?? ''])))) closeForm();
      };
      const fields = Object.entries(it.params).map(([name, what]) => {
        const inp = h('input', { class: 'txt', type: 'text', value: vals[name] ?? '', placeholder: what, 'aria-label': `${name}: ${what}` });
        inp.addEventListener('input', () => {
          vals[name] = inp.value;
        });
        inp.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') run();
        });
        F.push({ el: inp, activate: () => inp.focus() });
        return h('label', null, name, inp);
      });
      const go = h('button', { class: 'btn primary', type: 'button', text: 'Run', on: { click: run } });
      const cancel = h('button', { class: 'btn', type: 'button', text: 'Cancel', on: { click: closeForm } });
      F.push({ el: go, activate: run }, { el: cancel, activate: closeForm });
      return [b, h('div', { class: 'pform' }, fields, h('div', { class: 'btns' }, cancel, go))];
    };
    const actionRows = (list) => {
      const groups = new Map([['', []]]);
      for (const it of list) {
        const g = it.group ?? '';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(it);
      }
      return [...groups].filter(([, of]) => of.length).map(([g, of]) => {
        const rows = [...of.filter((it) => !it.danger), ...of.filter((it) => it.danger)].map(actionRow);
        return g ? h('div', { class: 'oacts', role: 'group', 'aria-label': g }, h('div', { class: 'sub', 'aria-hidden': 'true', text: g }), rows) : h('div', { class: 'oacts' }, rows);
      });
    };
    if (actions.length) {
      const more = actions.slice(ACTIONS_SHOWN);
      parts.push([actionRows(actions.slice(0, ACTIONS_SHOWN)), more.length ? fold(`fold:${rec.type}:more`, 'More actions', String(more.length), () => actionRows(more)) : null]);
    }

    // the values: the panel the type names; else the props the type put in its menu, and the others in a fold
    const propRow = (spec, label) => {
      const path = spec.path;
      return knobRow({ ...spec, id: `${id}:${path}`, value: rec.props?.[path] }, label ?? spec.label, {
        get: () => safe(() => core.entity(id))?.props?.[path],
        set: (v, row) => {
          const before = safe(() => core.entity(id));
          const r = safe(() => core.setEntity(id, { props: { [path]: v } }));
          if (!r || !r.ok) {
            if (row) row.title = r?.error ?? 'not changed';
            return false;
          }
          touch(id, before);
          if (S.edit) pushUndo({ kind: 'set', id, before: { props: { [path]: before?.props?.[path] } }, after: { props: { [path]: v } }, merge: `${id}:${path}` });
          return true;
        },
      });
    };
    const props = t?.props ?? [];
    const panel = t?.menu ? gamePanels().find((x) => x.id === t.menu) : null;
    const custom = panel ? core.merged.panels[panel.id]?.render : null;
    if (custom) {
      // the type's panel draws itself: it gets the thing it is about
      const box = h('div');
      try {
        const cleanup = custom(box, { items: flatItems(panelDoc(panel).items ?? []), close: () => ui.close('object'), theme: theme(), document: doc, entity: rec });
        if (typeof cleanup === 'function') (S.cleanups ??= []).push(cleanup);
      } catch (err) {
        box.append(h('div', { class: 'empty err', text: `This menu's render() threw: ${err?.message ?? err}` }));
      }
      if (box.childNodes.length) parts.push([box]);
    } else if (panel) {
      const kids = (panelDoc(panel).items ?? []).map((x) => item(x, 'object')).filter(Boolean);
      if (kids.length) parts.push(kids);
    } else if (props.length) {
      const listed = items.filter((it) => typeof it.prop === 'string');
      const rows = listed.map((it) => [props.find((x) => x.path === it.prop), it.label]).filter(([spec]) => spec).map(([spec, label]) => propRow(spec, label));
      const others = items.length ? props.filter((x) => !listed.some((it) => it.prop === x.path)) : [];
      if (!items.length) rows.push(...props.map((spec) => propRow(spec)));
      if (others.length) rows.push(fold(`fold:${rec.type}:props`, 'Properties', listed.length ? `${others.length} more` : String(others.length), () => others.map((spec) => propRow(spec))));
      parts.push(rows);
    }

    // what every object gets; one that cannot be used now stays, dimmed, and says why
    const tch = touched.get(id);
    const locked = rec.locked ? 'Locked' : '';
    const std = h('div', { class: 'std', role: 'group', 'aria-label': 'For every object' });
    const button = (label, sign, tip, why, go, danger = false) => {
      const b = h('button', { class: danger ? 'btn danger' : 'btn', type: 'button', 'aria-disabled': why ? 'true' : null, title: why || tip }, icon(sign), label);
      const press = () => (why ? say(why) : go());
      b.addEventListener('click', press);
      F.push({ el: b, activate: press, off: Boolean(why) });
      std.append(b);
    };
    if (t?.duplicate) {
      button('Duplicate', 'frames', 'Duplicate (Ctrl+D)', locked, () => {
        S.edit.sel = id;
        duplicateSel();
        ui.close('object');
      });
    }
    button('Reset', 'undo', production ? 'Put it back as it was' : 'Put it back as this build loaded it', locked || (tch?.added ? 'Added in this session: delete it instead' : tch && backPatch(rec, tch.base) ? '' : 'Nothing changed'), () => resetObject(id));
    if (!production) button('Copy changes', 'copy', 'Copy what you changed on this object, as text for your agent', entityChanges(id) ? '' : 'Nothing changed', () => copyObject(id));
    if (t?.remove) {
      button('Delete', 'trash', 'Delete (Del)', locked, () => {
        S.edit.sel = id;
        removeSel();
      }, true);
    }
    parts.push([std]);
    return parts.flatMap((part, i) => (i ? [h('div', { class: 'sep' }), ...part] : part)).flat(3).filter(Boolean);
  }
  /**
   * Entity edits made in the game, for Copy (lines like the window's Live edits note): for each thing, the items run
   * on it, then what was added, changed or deleted. `only`: one thing's lines.
   */
  function entityChanges(only) {
    const lines = [];
    const who = (type, id, label) => `${typeInfo(type)?.label ?? type} ${id} "${label}"`;
    for (const id of new Set([...touched.keys(), ...ran.map((r) => r.id)])) {
      if (only !== undefined && id !== only) continue;
      for (const r of ran) if (r.id === id) lines.push(`ran "${r.label}" on ${r.who}${Object.keys(r.params ?? {}).length ? ` with ${short(r.params)}` : ''}`);
      const t = touched.get(id);
      if (!t) continue;
      const now = safe(() => core.entity(id));
      if (t.added) {
        if (now) lines.push(`added ${who(now.type, id, now.label)} at (${GZ.fmtN(now.x)}, ${GZ.fmtN(now.y)})`);
        continue;
      }
      if (!now) {
        lines.push(`deleted ${who(t.type, id, t.base.label)}`);
        continue;
      }
      const diffs = [];
      for (const k of TF) if (Math.abs((now[k] ?? 0) - (t.base[k] ?? 0)) > 1e-9) diffs.push(`${k} ${GZ.fmtN(t.base[k])} -> ${GZ.fmtN(now[k])}`);
      for (const [k, v] of Object.entries(now.props ?? {})) if (JSON.stringify(v) !== JSON.stringify(t.base.props?.[k])) diffs.push(`${k} ${short(t.base.props?.[k])} -> ${short(v)}`);
      if (diffs.length) lines.push(`changed ${who(now.type, id, now.label)}: ${diffs.join(', ')}`);
    }
    return lines.join('\n');
  }
  function onEditDown(ev) {
    const E = S.edit;
    if (!E || ev.isPrimary === false || ev.button !== 0) return;
    if (E.popOpen) {
      editBack();
      return;
    }
    ecanvas.setPointerCapture?.(ev.pointerId);
    const p = { x: ev.clientX, y: ev.clientY };
    // a click on the stage gives the keys back to Edit mode (a menu loses focus)
    S.focus = null;
    paintFocus();
    if (E.place) {
      // the new thing is selected; no menu opens for it, and the one that was open closes
      if (S.objMenu) ui.close('object');
      const w = safe(() => core.toWorld(p));
      const r = w ? safe(() => core.create(E.place, w)) : null;
      if (r && r.ok) {
        touched.set(r.id, { base: null, type: E.place, added: true });
        pushUndo({ kind: 'create', id: r.id, record: r.entity });
        E.sel = r.id;
      }
      if (!ev.shiftKey) E.place = null;
      renderBar();
      return;
    }
    const so = selOutline();
    const part = so && E.tool !== 'select' ? gizmoAt(so, p) : null;
    let id = part ? E.sel : null;
    if (!id) {
      const r = safe(() => core.pick(p, { tolerancePx: 4 }));
      id = r && r.id && E.types.includes(safe(() => core.entity(r.id))?.type) ? r.id : null;
    }
    if (S.objMenu && id !== S.objMenu.id) ui.close('object');
    if (!id) {
      E.sel = null;
      return;
    }
    E.sel = id;
    const rec = safe(() => core.entity(id));
    if (!rec) return;
    const tf = typeInfo(rec.type)?.transform ?? {};
    const w0 = safe(() => core.toWorld(p));
    if (!w0) return;
    // `at` is where the press began on the page, `slop` how far it may travel and still be a click (a finger: 8 px);
    // a gizmo drag also keeps the arm and the place it began with
    const press = { id, rec, w0, tf, pointerId: ev.pointerId, at: p, slop: ev.pointerType === 'touch' ? 8 : 3, moved: false };
    if (part) {
      const basis = basisFor(so, part[0] === 's' ? true : undefined);
      E.drag = { ...press, kind: 'gizmo', part, basis, p0: p, arm: GZ.G.len, hang: hangs(so) };
    } else if (E.tool === 'move' && tf.move && !rec.locked) E.drag = { ...press, kind: 'move' };
    else E.drag = { ...press, kind: 'none' };
    // a finger or a pen held still opens the object menu before it lifts; a mouse opens it on release
    clearTimeout(E.press);
    if (ev.pointerType === 'mouse') return;
    E.press = setTimeout(() => {
      if (S.edit && E.drag && E.drag.id === id && !E.drag.moved) {
        E.drag = null;
        openObjectMenu(id, p);
      }
    }, 500);
  }
  function onEditMove(ev) {
    const E = S.edit;
    if (!E || (E.drag && ev.pointerId !== E.drag.pointerId)) return;
    const p = { x: ev.clientX, y: ev.clientY };
    E.pointer = p;
    const d = E.drag;
    if (!d) {
      const so = selOutline();
      E.live = so && E.tool !== 'select' ? gizmoAt(so, p) : null;
      const r = E.live ? null : safe(() => core.pick(p, { tolerancePx: 4 }));
      E.hover = r && r.id && E.types.includes(safe(() => core.entity(r.id))?.type) ? r.id : null;
      ecanvas.style.cursor = E.place ? 'crosshair' : E.live === 'ring' ? 'grab' : E.live ? 'pointer' : E.hover ? (E.tool === 'move' ? 'move' : 'pointer') : 'default';
      return;
    }
    if (!d.moved) {
      if (Math.hypot(p.x - d.at.x, p.y - d.at.y) < d.slop) return;
      // a drag, not a click: the thing's menu, when open, is out of the way until the drag ends
      d.moved = true;
      clearTimeout(E.press);
      if (S.objMenu?.id === d.id) {
        d.hid = true;
        render();
      }
    }
    if (d.kind === 'none') return;
    const w = safe(() => core.toWorld(p));
    if (!w) return;
    if (d.kind === 'gizmo') sizeGizmo(d.arm);
    const patch = GZ.dragPatch(d, w, { plane: gview.plane, snapMove: ev.shiftKey, snapRot: ev.shiftKey, snapScale: ev.shiftKey, moveStep: d.tf.snap || 1, rotStepDeg: d.tf.rotateSnap || 15, scaleStep: 0.25, pointer: p, alt: ev.altKey, ctrl: ev.ctrlKey });
    const r = safe(() => core.setEntity(d.id, patch));
    if (r && r.ok) d.last = patch;
  }
  function onEditUp(ev) {
    const E = S.edit;
    if (!E || (E.drag && ev.pointerId !== E.drag.pointerId)) return;
    clearTimeout(E.press);
    const d = E.drag;
    E.drag = null;
    if (!d) return;
    if (!d.moved) {
      // a click or a tap on a thing (or on a handle of the selected one): its menu opens; an open one stays
      if (ev.type === 'pointerup' && S.objMenu?.id !== d.id) openObjectMenu(d.id, d.at);
      return;
    }
    if (d.last) {
      touch(d.id, d.rec);
      const after = safe(() => core.entity(d.id));
      if (after) pushUndo({ kind: 'set', id: d.id, before: pickKeys(d.rec, d.last), after: pickKeys(after, d.last) });
    }
    // the menu the drag hid comes back, beside the thing where it is now
    if (d.hid) render();
  }
  function editKey(ev) {
    const E = S.edit;
    const mod = ev.ctrlKey || ev.metaKey;
    const code = ev.code;
    if (ev.repeat && !['Delete', 'Backspace'].includes(code) && !mod) return true;
    if (mod && code === 'KeyZ') ev.shiftKey ? redo() : undo();
    else if (mod && code === 'KeyY') redo();
    else if (mod && code === 'KeyD') {
      if (E.sel) duplicateSel();
    } else if (!mod && TOOL_KEYS[code]) setTool(TOOL_KEYS[code]);
    else if (code === 'Delete' || code === 'Backspace') {
      if (E.sel) removeSel();
    } else if (code === 'Escape') editBack();
    else if ((code === 'Enter' || code === 'NumpadEnter' || code === 'ContextMenu') && E.sel) {
      const box = selBox();
      openObjectMenu(E.sel, box ? { x: box.right, y: box.top } : null, true);
    }
    return true;
  }
  /** One step back in Edit mode: placing, then the object menu, the selection, then Edit mode itself. */
  function editBack() {
    const E = S.edit;
    if (!E) return;
    if (E.popOpen) E.popOpen = false;
    else if (E.place) E.place = null;
    else if (S.objMenu) ui.close('object');
    else if (E.sel) E.sel = null;
    else {
      stopEditing();
      return;
    }
    renderBar();
  }
  function editFrame() {
    const E = S.edit;
    if (!E || !ecanvas) return;
    if (E.sel !== E.barSel) {
      E.barSel = E.sel;
      renderBar();
      toolHint();
    } else if ((E.placeTick = ((E.placeTick ?? 0) + 1) % 6) === 0) placeBar();
    const dpr = win.devicePixelRatio || 1;
    const W = win.innerWidth || 800;
    const H = win.innerHeight || 600;
    if (ecanvas.width !== Math.round(W * dpr) || ecanvas.height !== Math.round(H * dpr)) {
      ecanvas.width = Math.round(W * dpr);
      ecanvas.height = Math.round(H * dpr);
    }
    const g = ecanvas.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    // the selected thing's outline: the game's own accent, else the lighter violet that shows on any scene
    const accent = desc()?.theme?.accent ?? LOOK.line;
    const all = outlinesNow();
    for (const o of all) {
      const pts = o.ring && o.ring.length ? o.ring : o.corners;
      if (!pts || !pts.length) continue;
      g.beginPath();
      pts.forEach((pt, i) => (i ? g.lineTo(pt.x, pt.y) : g.moveTo(pt.x, pt.y)));
      g.closePath();
      const sel = o.id === E.sel;
      g.lineWidth = sel ? 2 : o.id === E.hover ? 1.5 : 1;
      g.strokeStyle = sel ? accent : o.id === E.hover ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.28)';
      g.stroke();
    }
    const so = all.find((o) => o.id === E.sel);
    // the menu of the selected thing is tied to it: a short line in the outline's colour, from its box to the menu
    const tied = so ? layer.querySelector('.menu.tied:not([hidden])') : null;
    const box = tied ? boxOf(so) : null;
    if (box) {
      const m = tied.getBoundingClientRect();
      const mid = (lo, hi, v) => Math.max(lo, Math.min(hi, v));
      let line = null;
      if (m.left >= box.right || m.right <= box.left) {
        const y = mid(box.top + 1, box.bottom - 1, m.top + 22);
        line = m.left >= box.right ? [box.right, y, m.left, y] : [m.right, y, box.left, y];
      } else if (m.top >= box.bottom || m.bottom <= box.top) {
        const x = mid(m.left + 12, m.right - 12, (box.left + box.right) / 2);
        line = m.top >= box.bottom ? [x, box.bottom, x, m.top] : [x, m.bottom, x, box.top];
      }
      if (line) {
        g.beginPath();
        g.moveTo(line[0], line[1]);
        g.lineTo(line[2], line[3]);
        g.lineWidth = 2;
        g.strokeStyle = accent;
        g.stroke();
      }
    }
    if (so) {
      const parts = E.tool === 'select' ? [] : partsFor(so);
      const b = E.drag && E.drag.basis && E.drag.id === so.id ? basisFor(so, E.drag.basis.local) : basisFor(so);
      GZ.drawGizmo(g, { parts, o: so, b, tool: E.tool, live: E.drag?.part ?? E.live, drag: E.drag }, gview);
    }
    const d = E.drag;
    if (d && d.moved && d.measure && E.pointer) {
      g.font = `600 12px ${LOOK.mono}`;
      const tw = g.measureText(d.measure).width;
      const x = Math.min(E.pointer.x + 16, W - tw - 20);
      const y = Math.max(E.pointer.y - 28, 8);
      g.fillStyle = 'rgba(10,10,12,.74)';
      g.beginPath();
      if (g.roundRect) g.roundRect(x, y, tw + 16, 22, 11);
      else g.rect(x, y, tw + 16, 22);
      g.fill();
      g.fillStyle = '#fff';
      g.fillText(d.measure, x + 8, y + 15);
    }
  }

  /** Open a menu. A 'pointer' menu without a point opens at the last pointer position, or centred when there was none. */
  function openPanel(id, place) {
    S.D = null;
    const m = menuById(id);
    if (!m) return false;
    const entry = {};
    if (place && Number.isFinite(place.x) && Number.isFinite(place.y)) Object.assign(entry, { x: place.x, y: place.y });
    if (place && typeof place.at === 'string') entry.at = place.at;
    if ((entry.at ?? m.at) === 'pointer' && entry.x === undefined) {
      if (S.lastPointer) Object.assign(entry, S.lastPointer);
      else entry.at = 'center';
    }
    if (!S.open.has(id)) {
      S.open.set(id, entry);
      S.order.push(id);
      if (m.pause) holdPause(id);
    } else if (place) S.open.set(id, entry);
    // a floating menu opened from a HUD button can leave the keys with the game
    if (!(place && place.focus === false) || isModal(id)) {
      if (!ui.taken()) takeInput();
      S.focus = id;
      S.fIdx = 0;
    }
    render();
    return true;
  }

  const ui = {
    root,
    host,
    /** The in-game menus available now ('tweaks' when loose in-game items exist). */
    menus: () => menus().map((m) => m.id),
    open: (id, place) => openPanel(id, place),
    close(id) {
      if (id === undefined) for (const x of [...S.open.keys()]) closeQuiet(x);
      else closeQuiet(id);
      if (!S.order.length) {
        S.search = '';
        drafts.clear();
      }
      render();
      return true;
    },
    toggle(id, place) {
      return S.open.has(id) ? ui.close(id) : ui.open(id, place);
    },
    isOpen: (id) => (id === undefined ? S.open.size > 0 : S.open.has(id)),
    /** A menu or Edit mode has the keys and the pad (and, after a pad button closed one, until it is released). */
    taken: () => Boolean((S.focus && S.open.has(S.focus)) || S.edit || S.padLatch),
    /** A pausing menu or Edit mode is holding the game. */
    pausing: () => S.pausedBy.size > 0,
    refresh() {
      S.D = null;
      S.rev = -1;
    },
    destroy() {
      S.destroyed = true;
      win.cancelAnimationFrame?.(S.raf);
      win.removeEventListener('keydown', onKeyDown, true);
      win.removeEventListener('resize', refit);
      win.removeEventListener('keyup', onKeyUp, true);
      win.removeEventListener('pointerdown', onPointerDown, true);
      win.removeEventListener('pointerup', pointerUp, true);
      win.removeEventListener('gamepaddisconnected', disconnect);
      if (win[overlayPad] === borrowPad) delete win[overlayPad];
      if (win[INPUT_TAKEN_HOOK] === takenHook) delete win[INPUT_TAKEN_HOOK];
      win.removeEventListener('pointercancel', pointerUp, true);
      host.remove();
    },
    /** Edit mode in the game: the types it may edit (default: every type placed in the game), the tools, the bar, the bands it keeps clear of. */
    startEditing,
    stopEditing,
    isEditing: () => Boolean(S.edit),
    /** Edit mode as the game's own bar needs it, or null when not editing. */
    editState: barState,
    setEditTool: (id) => {
      if (!S.edit || !S.edit.tools.includes(id)) return false;
      setTool(id);
      return true;
    },
    undoEdit: () => {
      if (!S.edit) return false;
      undo();
      return true;
    },
    redoEdit: () => {
      if (!S.edit) return false;
      redo();
      return true;
    },
    placeType: (type) => setPlace(type),
    /** For tests. */
    _state: S,
    _h: h,
    _desc: desc,
    _render: render,
  };
  const takenHook = () => ui.taken();
  win[INPUT_TAKEN_HOOK] = takenHook;
  return ui;
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/** The ink for a letter on a type's colour (#rgb or #rrggbb): near-black on a light colour, white on a dark one. */
function inkOn(hex) {
  const s = String(hex).replace('#', '');
  const [r, g, b] = (s.length < 6 ? [...s.slice(0, 3)].map((c) => c + c) : [s.slice(0, 2), s.slice(2, 4), s.slice(4, 6)]).map((c) => {
    const v = parseInt(c, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  // the luminance at which black and white ink contrast alike
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#0a0a0c' : '#fff';
}

/** A number field's keyboard: the decimal pad has no minus key on phones, so it is only for values that cannot go below 0. */
function numMode(k) {
  return num(k.min) && k.min >= 0 ? 'decimal' : null;
}

/** A typed number: a decimal comma reads as a point; digits grouped by commas (1,000) are not a number. */
function numIn(text) {
  const t = String(text).trim();
  return !t || /^-?\d{1,3}(,\d{3})+$/.test(t) ? NaN : Number(t.replace(',', '.'));
}
