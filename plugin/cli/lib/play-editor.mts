// The live editor of the playtest window (./play-page.mts): what the game declared with the playtest kit's
// defineKnobs / defineEditor (plugin/kit/editor-core.js), drawn in the window. The game's frame is on the same origin,
// so the editor calls window.__playtest.editor directly: describe() builds the panels, setKnob / setEntity / create /
// remove / duplicate change the running game, toScreen / toWorld / outlines / pick place the stage overlay (handles
// to move, rotate and resize in the gameplay plane, also through a 3D camera), renderControl lets the game draw its own
// widgets into the window. Changes since the build loaded go to each item's sinks (a JSON file, the agent, a game
// handler, the clipboard) with Keep changes, in one step; file writes and the agent's note go through the window's
// server (action "editor"). What was kept can be read again afterwards, per destination. A loaded game with the kit
// that declares nothing the panel shows (or whose kit is older than the editor) keeps a Tweaks tab with a notice: what
// Tune, Play | Edit and Live would give the owner, and one button that sends the agent a ready note (action "note").
//
// In Edit mode a click on an object opens its menu: the items its type declared (describe().types[].items, run with
// runItem), its props, then what every object gets (Note about this, Duplicate, Reset, Copy changes, Delete). The menu
// is drawn as a card beside the object, as a quick bar over it with the rest in the side panel, or in the side panel
// alone: the Menu control of the Edit tools says which (the owner's choice, kept by the window's server; else the
// project's default; else the game's; else by the size of the game view: objectMenuPlace).
//
// `editorApp` is sent to the browser as source text (like ./play-capture.mts), so nothing outside it is in scope there:
// it lives in ./play-editor.page.mjs (plain JavaScript, so its text ships as written; play-editor.page.d.mts types it),
// and this module re-exports it. The gizmos come from the kit (plugin/kit/editor-gizmo.js, also copied into games for
// their own Edit mode): the page inlines that file as GIZMO_SCRIPT and hands it over as host.gizmo. The object menu's
// geometry (the three placers of ./play-editor.page.mjs) goes the same way, as MENU_GEO_SCRIPT and host.menuGeo.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AXIS, GIZMO_EXPORTS } from '../../kit/editor-gizmo.js';
import { TOKENS } from './ui-kit.mts';
import { editorApp, objectMenuBarPlace, objectMenuCardPlace, objectMenuPlace } from './play-editor.page.mjs';

export type { EditorApi, EditorAppFn, EditorHost, EditorTab, GizmoModule, MenuGeo, ObjectMenuBarPlaceFn, ObjectMenuCardPlaceFn, ObjectMenuPlaceFn } from './play-editor.page.mjs';
export { editorApp, objectMenuBarPlace, objectMenuCardPlace, objectMenuPlace };

/** The kit's gizmo module as a script expression: one implementation for the window and the game. */
export const GIZMO_SCRIPT = (() => {
  const text = readFileSync(fileURLToPath(new URL('../../kit/editor-gizmo.js', import.meta.url)), 'utf8');
  return `(() => {\n${text.replace(/^export /gm, '')}\nreturn { ${GIZMO_EXPORTS.join(', ')} };\n})()`;
})();

/** The object menu's geometry as a script expression: what the window runs is what the tests check. */
export const MENU_GEO_SCRIPT = `({ place: ${objectMenuPlace.toString()}, card: ${objectMenuCardPlace.toString()}, bar: ${objectMenuBarPlace.toString()} })`;

/**
 * The light theme's tokens as declarations. The card and the quick bar of the object menu sit on the stage, which is
 * night in both themes, and take the window's theme: they are window chrome, not part of the game.
 */
const DAY = Object.entries(TOKENS.light).map(([k, v]) => `--${k}:${v}`).join(';');

export const EDITOR_CSS = `<style>
/* One meaning per colour: accent = selection, focus, the active mode; amber (--edt) = not kept yet; green (--acc) = kept;
   red = errors. Type colours only identify things. Density: rows 30 px, labels and units in the small size, numbers,
   hex values and curve names in the code face, names and text values in the sans, controls 26 px high. Hover means
   "you can do something here": a row's tools (pin, hide, reset, the grip) show on hover or keyboard focus only. */
.epane{display:flex;flex-direction:column;min-height:100%}
.ebody{flex:1 1 auto;display:flex;flex-direction:column;padding:0 0 12px;animation:efade .16s ease-out}
@keyframes efade{from{opacity:0;transform:translateY(3px)}}
/* sections: a knob set, Pinned, a group of buttons, the readouts */
.esec{padding:4px 14px 8px;border-bottom:1px solid var(--line-soft)}
.esec:last-child{border-bottom:0}
.esec[data-open="false"]{padding-bottom:4px}
.esec-head{position:relative;display:flex;align-items:center;gap:4px;min-height:32px;min-width:0}
.esec-toggle{display:inline-flex;align-items:center;gap:5px;min-width:0;height:24px;padding:0 6px 0 3px;margin-left:-5px;border-radius:var(--r-md);color:var(--muted)}
.esec-toggle:hover{background:var(--hover);color:var(--text)}
.esec-toggle .ic.chev,.egroup-toggle .ic.chev{color:var(--faint);transition:transform var(--t-base) var(--ease)}
.esec[data-open="false"] .esec-toggle .ic.chev{transform:rotate(-90deg)}
.esec-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-micro);font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.esec-toggle .esec-title{color:inherit}
.esec-head>.ic{color:var(--faint)}
.esec.ehidden>.esec-head>:not(.etools){opacity:.5}
.einfo{display:inline-grid;place-items:center;flex:none;width:18px;height:18px;border-radius:var(--r-md);color:var(--faint);cursor:help}
.einfo:hover,.einfo:focus-visible{background:var(--hover);color:var(--text)}
.ecount{display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:16px;height:16px;padding:0 5px;border-radius:var(--r-pill);background:var(--edt-soft);color:var(--edt);font-size:var(--fs-micro);font-weight:600;font-variant-numeric:tabular-nums}
.eline{padding:12px 14px;color:var(--muted);font-size:var(--fs-small)}
/* the tools of a row, a group or a set (pin, hide, reset): on hover or keyboard focus */
.etools{display:inline-flex;align-items:center;gap:1px;flex:none;opacity:0;transition:opacity var(--t-fast) var(--ease)}
.esec-head>.etools{margin-left:auto}
.esec-head:hover>.etools,.esec-head:focus-within>.etools,.egroup-head:hover>.etools,.egroup-head:focus-within>.etools{opacity:1}
.etool{display:grid;place-items:center;flex:none;width:20px;height:20px;border-radius:var(--r-md);color:var(--faint)}
.etool:hover{background:var(--press);color:var(--text)}
.etool[aria-pressed="true"]{color:var(--accent-text)}
/* the slim line over many knobs: how many, changed only, fold all */
.etune-head{display:flex;align-items:center;gap:2px;height:34px;padding:0 8px 0 14px;border-bottom:1px solid var(--line-soft);color:var(--muted);font-size:var(--fs-small);font-weight:600;font-variant-numeric:tabular-nums}
.etune-head .grow{min-width:4px}
.etoggle{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 8px;border-radius:var(--r-md);color:var(--muted);font-size:var(--fs-small);font-weight:600;white-space:nowrap}
.etoggle:hover:not(:disabled){background:var(--hover);color:var(--text)}
.etoggle:disabled{opacity:.45}
.etoggle[aria-pressed="true"]{background:var(--edt-soft);color:var(--edt)}
.etoggle .ecount{background:transparent;padding:0}
/* the layout footer: hidden items, Reset layout */
.efoot{display:flex;align-items:center;gap:8px;min-height:38px;margin-top:2px;padding:4px 14px;color:var(--muted);font-size:var(--fs-small);font-weight:600}
.efoot .eswitch{margin-left:2px}
.efoot .linkbtn{font-size:var(--fs-small);padding:3px 6px}
/* groups and rows */
.egroup{margin:1px 0}
.egroup-head{position:relative;display:flex;align-items:center;gap:4px;height:28px;margin:0 -8px 0 -14px;padding:0 6px 0 14px;border-radius:var(--r-md)}
.egroup-head:hover{background:var(--hover)}
.egroup-toggle{display:flex;align-items:center;gap:5px;flex:1 1 auto;min-width:0;height:28px;color:var(--muted);font-size:var(--fs-small);font-weight:600;text-align:left}
.egroup-toggle:hover{color:var(--text)}
.egroup-toggle .elabel-text{flex:0 1 auto}
.egroup[data-open="false"] .egroup-toggle .ic.chev{transform:rotate(-90deg)}
.egroup-body{padding-left:12px}
.egroup[data-open="false"]>.egroup-body{display:none}
.egroup.ehidden>.egroup-head>:not(.etools){opacity:.5}
.erow{position:relative;display:grid;grid-template-columns:minmax(132px,1fr) minmax(0,1.2fr);align-items:center;column-gap:10px;min-height:30px;padding:2px 8px 2px 14px;margin:0 -8px 0 -14px;border-radius:var(--r-md);transition:background var(--t-fast) var(--ease)}
.erow:hover{background:var(--hover)}
.erow.wide{grid-template-columns:minmax(0,1fr);row-gap:4px;padding-top:5px;padding-bottom:6px}
.erow::before{content:"";position:absolute;left:2px;top:8px;bottom:8px;width:2.5px;border-radius:var(--r-sm);background:var(--edt);opacity:0;transition:opacity var(--t-base) var(--ease)}
.erow.changed::before{opacity:1}
.erow.changed>.elabel{color:var(--text);font-weight:600}
.erow.flash{animation:eflash .8s ease-out}
@keyframes eflash{from{background:var(--edt-soft)}}
.erow.ehidden{opacity:.45}
.erow.ehidden:hover,.erow.ehidden:focus-within{opacity:.85}
.elabel{position:relative;display:flex;align-items:center;gap:5px;min-width:0;min-height:22px;color:var(--muted);font-size:var(--fs-small);font-weight:600}
.elabel-text{flex:1 1 auto;min-width:0;line-height:1.25;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:normal}
.egroup-toggle .elabel-text,.om-card .elabel-text{display:block;text-overflow:ellipsis;white-space:nowrap}
.esub{color:var(--muted);font-weight:400;font-size:var(--fs-small)}
.elabel.scrub{cursor:ew-resize}
.elabel.scrub:hover .elabel-text{text-decoration:underline dotted var(--faint);text-underline-offset:3px}
/* a row's tools sit over the end of its label, on the panel's own ground: they take no width */
.erow>.elabel>.etools{position:absolute;right:-5px;top:50%;transform:translateY(-50%);padding-left:4px;border-radius:var(--r-sm);background:var(--chrome);pointer-events:none}
.erow:hover>.elabel>.etools,.erow:focus-within>.elabel>.etools{opacity:1;pointer-events:auto}
.ecard .erow>.elabel>.etools,.einsp .erow>.elabel>.etools,.om-card .erow>.elabel>.etools{background:var(--surface)}
.egrip{position:absolute;left:2px;top:50%;transform:translateY(-50%);display:grid;place-items:center;width:12px;height:22px;border-radius:var(--r-sm);color:var(--faint);cursor:grab;opacity:0;touch-action:none;transition:opacity var(--t-fast) var(--ease)}
.erow:hover>.egrip,.egrip:focus-visible{opacity:1}
.egrip:hover{color:var(--text)}
.egrip:active{cursor:grabbing}
.erow.dragging{z-index:4;background:var(--surface);box-shadow:var(--pop)}
.erow.drop-before::after,.erow.drop-after::after{content:"";position:absolute;left:14px;right:8px;height:2px;border-radius:var(--r-sm);background:var(--accent-text)}
.erow.drop-before::after{top:-1px}
.erow.drop-after::after{bottom:-1px}
.ectl{display:flex;align-items:center;gap:6px;min-width:0}
.eunit{flex:none;color:var(--muted);font-size:var(--fs-small);font-weight:400;white-space:nowrap}
/* a number with a unit: one box, the number then its unit, so every box ends at the same edge */
.enumw{display:inline-flex;align-items:center;flex:none;height:26px;border-radius:var(--r-md);border:1px solid transparent;background:var(--well);transition:border-color var(--t-fast) var(--ease),background var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.enumw:hover{border-color:var(--line)}
.enumw:focus-within{border-color:var(--accent-line);background:var(--surface);box-shadow:0 0 0 3px var(--accent-soft)}
.enumw>.enum,.enumw>.enum:hover,.enumw>.enum:focus{width:44px;height:24px;padding:0 4px 0 6px;border:0;background:transparent;box-shadow:none}
.enumw>.eunit{padding-right:7px}
/* the controls */
.erng{-webkit-appearance:none;appearance:none;flex:1 1 auto;min-width:36px;height:20px;margin:0;background:transparent;cursor:pointer;--p:50%}
.erng:focus{outline:none}
.erng::-webkit-slider-runnable-track{height:3px;border-radius:var(--r-sm);background:linear-gradient(90deg,var(--accent-text) var(--p),var(--line-strong) var(--p))}
.erng::-moz-range-track{height:3px;border-radius:var(--r-sm);background:var(--line-strong)}
.erng::-moz-range-progress{height:3px;border-radius:var(--r-sm);background:var(--accent-text)}
.erng::-webkit-slider-thumb{-webkit-appearance:none;width:13px;height:13px;margin-top:-5px;border:0;border-radius:50%;background:#fff;box-shadow:0 0 0 1.5px var(--accent-line),0 1px 3px rgba(0,0,0,.3);transition:transform var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease)}
.erng::-moz-range-thumb{width:13px;height:13px;border:0;border-radius:50%;background:#fff;box-shadow:0 0 0 1.5px var(--accent-line),0 1px 3px rgba(0,0,0,.3)}
.erng:hover::-webkit-slider-thumb{transform:scale(1.12)}
.erng:active::-webkit-slider-thumb,.erng:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 1.5px var(--accent-line),0 0 0 5px var(--accent-soft)}
.erng:disabled{opacity:.45;cursor:default}
.enum{width:56px;flex:none;height:26px;padding:0 7px;border-radius:var(--r-md);border:1px solid transparent;background:var(--well);color:var(--text);font:400 var(--fs-small)/1.2 var(--mono);text-align:right;font-variant-numeric:tabular-nums;-moz-appearance:textfield;transition:border-color var(--t-fast) var(--ease),background var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.enum::-webkit-outer-spin-button,.enum::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.enum.grow{flex:1 1 auto;width:auto;min-width:0}
.enum:hover,.etext:hover,.esel:hover{border-color:var(--line)}
.enum:focus,.etext:focus,.esel:focus{outline:none;border-color:var(--accent-line);background:var(--surface);box-shadow:0 0 0 3px var(--accent-soft)}
.enum:disabled{opacity:.5}
.etext{flex:1 1 auto;min-width:0;height:26px;padding:0 8px;border-radius:var(--r-md);border:1px solid transparent;background:var(--well);color:var(--text);font:inherit;font-size:var(--fs-small);transition:border-color var(--t-fast) var(--ease),background var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
textarea.etext{height:auto;min-height:52px;padding:6px 8px;resize:vertical;line-height:1.45}
.esel{flex:1 1 auto;min-width:0;height:26px;padding:0 5px;border-radius:var(--r-md);border:1px solid transparent;background:var(--well);color:var(--text);font:inherit;font-size:var(--fs-small)}
.eseg{display:inline-flex;flex-wrap:wrap;gap:2px;padding:2px;border-radius:var(--r-md);background:var(--well)}
.eseg button{height:22px;padding:0 8px;border-radius:var(--r-md);font-size:var(--fs-small);font-weight:600;color:var(--muted);transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.eseg button:hover{color:var(--text)}
.eseg button[aria-pressed="true"]{background:var(--surface);color:var(--text);box-shadow:var(--shadow),0 0 0 1px var(--line)}
/* A modal over the toolbar leaves the live scene at its original size, clear of cards and handles. */
.ecmp{position:fixed;inset:0 0 auto;margin:0;width:100%;max-width:none;padding:8px 16px;border:0;border-bottom:1px solid var(--line-strong);box-shadow:var(--shadow-sm);background:var(--surface-1);color:var(--text);font:inherit}
.ecmp[open]{display:flex;gap:8px;align-items:center;justify-content:center}
.ecmp::backdrop{background:transparent}
.ecmp>b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-right:10px}
.ecmp .eseg,.ecmp .btn{flex:none}
.ecmp .eseg button{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px}
.ecmp .eseg button[aria-pressed=true]{background:var(--accent);color:var(--accent-ink)}
.ecmp .eseg button[aria-pressed=true] .kbd{color:inherit;border-color:currentColor;background:none}
.app.play:has(.ecmp[open]) :is(.eov,.ehud,.ering,.estatus,.om-card,.om-quick){visibility:hidden}
.app.play:has(.ecmp[open]) :is(.top,.tools,.insp){opacity:.5}
@media(max-width:620px){
 .ecmp[open]{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px;padding:4px 8px}
 .ecmp>b{font-size:var(--fs-small);margin:0}
 .ecmp .eseg{grid-column:1/-1;grid-row:2}
 .ecmp .eseg button{flex:1}
}
.eswitch{position:relative;width:30px;height:18px;border-radius:var(--r-pill);background:var(--line-strong);transition:background var(--t-base) var(--ease);flex:none}
.eswitch::after{content:"";position:absolute;left:2px;top:2px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:transform var(--t-base) var(--ease)}
.eswitch[aria-checked="true"]{background:var(--accent-text)}
.eswitch[aria-checked="true"]::after{transform:translateX(12px)}
.ecolor{width:24px;height:24px;flex:none;padding:0;border:0;border-radius:var(--r-md);background:none;cursor:pointer;box-shadow:inset 0 0 0 1px var(--line)}
.ecolor::-webkit-color-swatch-wrapper{padding:3px}.ecolor::-webkit-color-swatch{border:0;border-radius:var(--r-sm)}
.ecolor::-moz-color-swatch{border:0;border-radius:var(--r-sm)}
.ehex{max-width:84px;font-family:var(--mono);font-size:var(--fs-small)}
.ecolor-row{flex-wrap:wrap}
.ecolor-row>.erng{min-width:48px}
.ecolors{display:flex;gap:5px;flex-wrap:wrap;flex-basis:100%;padding:1px 3px 4px}
.ecolors button{width:16px;height:16px;border-radius:50%;box-shadow:inset 0 0 0 1px var(--line-strong)}
.ecolors button[aria-pressed=true],.ecolors button:hover{outline:1px solid var(--text);outline-offset:1px}
.evec{display:grid;gap:3px;flex:1 1 auto;min-width:0}
.evec-cell{display:flex;align-items:center;min-width:0;height:26px;border-radius:var(--r-md);background:var(--well);border:1px solid transparent;transition:border-color var(--t-fast) var(--ease)}
.evec-cell:hover{border-color:var(--line)}
.evec-cell:focus-within{border-color:var(--accent-line);background:var(--surface);box-shadow:0 0 0 3px var(--accent-soft)}
.evec-cell b{flex:none;width:16px;text-align:center;font:600 var(--fs-micro)/1.2 var(--mono);cursor:ew-resize;color:var(--muted)}
.evec-cell b.ax-x{color:${AXIS.x}}.evec-cell b.ax-y{color:${AXIS.y}}.evec-cell b.ax-z{color:${AXIS.z}}
.evec-cell .enum{width:auto;height:24px;flex:1 1 auto;min-width:0;padding:0 6px 0 0;background:transparent;border:0;box-shadow:none}
.erange{position:relative;flex:1 1 auto;height:20px;min-width:96px}
.erange input{position:absolute;inset:0;width:100%;margin:0;background:none;pointer-events:none;-webkit-appearance:none;appearance:none}
.erange input::-webkit-slider-runnable-track{background:none}
.erange input::-webkit-slider-thumb{pointer-events:auto;-webkit-appearance:none;width:13px;height:13px;margin-top:3.5px;border:0;border-radius:50%;background:#fff;box-shadow:0 0 0 1.5px var(--accent-line),0 1px 3px rgba(0,0,0,.3);cursor:pointer}
.erange input::-moz-range-thumb{pointer-events:auto;width:13px;height:13px;border:0;border-radius:50%;background:#fff;box-shadow:0 0 0 1.5px var(--accent-line);cursor:pointer}
.erange-track{position:absolute;left:0;right:0;top:8.5px;height:3px;border-radius:var(--r-sm);background:var(--line-strong)}
.erange-fill{position:absolute;top:8.5px;height:3px;border-radius:var(--r-sm);background:var(--accent-text)}
.erange-num{width:46px}
.edial{width:24px;height:24px;flex:none;cursor:grab;touch-action:none}
.edial:active{cursor:grabbing}
.edial circle{fill:var(--well);stroke:var(--line-strong)}
.edial line{stroke:var(--accent-text);stroke-width:2.5;stroke-linecap:round}
.edial .hub{fill:var(--accent-text);stroke:none}
/* big controls fold to one row (a preview and the value) and open in place, one at a time */
.efold{display:flex;align-items:center;gap:7px;width:100%;min-width:0;height:26px;padding:0 6px 0 3px;border-radius:var(--r-md);border:1px solid transparent;background:var(--well);color:var(--text);text-align:left;transition:border-color var(--t-fast) var(--ease),background var(--t-fast) var(--ease)}
.efold:hover{border-color:var(--line)}
.efold[aria-expanded="true"]{border-color:var(--accent-line);background:var(--surface)}
.efold-thumb{flex:none;display:grid;place-items:center;width:30px;height:18px;border-radius:var(--r-sm);overflow:hidden;color:var(--faint)}
.efold-thumb svg{display:block}
.efold-thumb .path{fill:none;stroke:var(--accent-text);stroke-width:1.6;stroke-linecap:round}
.efold-thumb .base{stroke:var(--line-strong);stroke-width:1;stroke-dasharray:1.5 1.5}
.efold-sum{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:400 var(--fs-small)/1.2 var(--mono);color:var(--muted)}
.efold>.ic.chev{color:var(--faint);transition:transform var(--t-base) var(--ease)}
.efold[aria-expanded="true"]>.ic.chev{transform:rotate(180deg)}
.efold-body{grid-column:1 / -1;min-width:0;padding:4px 0 2px;animation:efade .14s ease-out}
.ecurve{display:block;width:100%;height:118px;border-radius:var(--r-md);background:var(--well);touch-action:none}
.ecurve .grid{stroke:var(--line);stroke-width:.5}
.ecurve .guide{stroke:var(--line-strong);stroke-dasharray:2 2;stroke-width:.6}
.ecurve .path{fill:none;stroke:var(--accent-text);stroke-width:2.2;stroke-linecap:round}
.ecurve .arm{stroke:var(--muted);stroke-width:.8}
.ecurve .knob{fill:var(--surface);stroke:var(--accent-text);stroke-width:1.8;cursor:grab;transition:r var(--t-fast) var(--ease)}
.ecurve .knob:hover{r:4.6}
.ecurve-editor{display:grid;gap:8px;width:100%;min-width:0}
.ecurve-editor>.esel{justify-self:end}
.ecurve-fields{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.ecurve-fields label{display:grid;gap:3px;min-width:0}
.ecurve-fields .enum{width:100%;min-width:0}
.ectl.egrad-tools{flex-wrap:wrap}
.egrad-tools .esel{width:auto;flex:1 1 80px}
.egrad-tools .enum{width:62px}
.egrad-tools .btn{min-width:28px;min-height:28px;padding:4px}
.egrad{position:relative;height:22px;border-radius:var(--r-md);box-shadow:inset 0 0 0 1px rgba(0,0,0,.12);cursor:copy;margin-bottom:12px}
.egrad-stop{position:absolute;top:18px;width:12px;height:12px;margin-left:-6px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:2px solid var(--surface);box-shadow:0 0 0 1px var(--line-strong),0 1px 2px rgba(0,0,0,.2);cursor:ew-resize;touch-action:none}
.egrad-stop.sel{box-shadow:0 0 0 2px var(--accent-line),0 1px 2px rgba(0,0,0,.2)}
.ecard{display:flex;flex-direction:column;padding:4px 10px;border-radius:var(--r-lg);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line)}
.ecard .erow{margin:0 -4px;padding:2px 4px}
.ecard .erow::before{display:none}
.ecard .eyebrow{margin:3px 0 1px}
.ecustom{position:relative;width:100%;border-radius:var(--r-md);background:var(--well);overflow:hidden}
.eerr{color:var(--rej);font-size:var(--fs-small)}
.easset{display:flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0}
.easset img{width:24px;height:24px;border-radius:var(--r-md);object-fit:contain;flex:none;background:var(--raised)}
/* Scene */
.etoolbar{display:flex;align-items:center;gap:2px;padding:6px 8px 0 14px;min-height:34px}
.etoolbar .eyebrow{margin-right:auto}
.eadd{display:flex;flex-wrap:wrap;gap:5px;padding:2px 14px 10px;border-bottom:1px solid var(--line-soft)}
.echip{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px 0 4px;border-radius:var(--r-md);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);font-size:var(--fs-small);font-weight:600;transition:box-shadow var(--t-fast) var(--ease),transform var(--t-fast) var(--ease),background var(--t-fast) var(--ease)}
.echip:hover{box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow);transform:translateY(-1px)}
.echip[aria-pressed="true"]{background:var(--accent-soft);box-shadow:inset 0 0 0 1.5px var(--accent-line);color:var(--accent-text);transform:none}
.eswatch{width:18px;height:18px;border-radius:50%;flex:none;display:grid;place-items:center;font-size:var(--fs-small);font-weight:600;line-height:1;color:#fff;text-shadow:0 1px 1px rgba(0,0,0,.35)}
.eswatch.sm{width:8px;height:8px;font-size:0}
/* filter chips (Scene types, the Panels picker): they wrap */
.efilter{display:flex;flex-wrap:wrap;gap:4px;padding:8px 14px 2px}
.efilter button{display:inline-flex;align-items:center;gap:5px;flex:none;max-width:200px;height:24px;padding:0 9px;border-radius:var(--r-pill);font-size:var(--fs-small);font-weight:600;color:var(--muted);box-shadow:inset 0 0 0 1px var(--line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.efilter button:hover{color:var(--text);box-shadow:inset 0 0 0 1px var(--line-strong)}
.efilter button[aria-pressed="true"]{background:var(--accent-soft);color:var(--accent-text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.efilter .n{font:600 var(--fs-micro)/1.2 var(--mono);opacity:.7}
.efilter button.bad::before,.efilter button.new::before{content:"";width:6px;height:6px;border-radius:50%;flex:none;background:var(--rej)}
.efilter button.new::before{background:var(--accent-text)}
.epick{border-bottom:1px solid var(--line-soft);padding-bottom:8px}
.einsp{margin:8px 10px 4px;padding:6px 10px 6px;border-radius:var(--r-lg);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line),var(--shadow);animation:efade .16s ease-out}
.einsp-head{display:flex;align-items:center;gap:7px;min-height:30px;margin-bottom:4px;min-width:0}
.einsp-head b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-ui)}
.einsp .erow{margin:0 -6px;padding:2px 6px}
.einsp .erow::before{left:-3px}
.etype{flex:none;height:18px;padding:0 7px;border-radius:var(--r-pill);background:var(--well);color:var(--muted);font-size:var(--fs-small);font-weight:600;line-height:18px}
/* what the selected thing allows: neutral chips (a struck-through one it cannot do), limits in short, full in the tooltip */
.ecaps{display:flex;flex-wrap:wrap;gap:4px;margin:-2px 0 6px}
.ecap{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px;border-radius:var(--r-pill);background:var(--well);color:var(--text);font-size:var(--fs-small);font-weight:600;white-space:nowrap;cursor:default}
.ecap-sub{color:var(--muted);font-weight:400}
.ecap.no{background:transparent;color:var(--muted);font-weight:400;box-shadow:inset 0 0 0 1px var(--line)}
.ecap.lock{color:var(--muted)}
button.ecap{cursor:pointer}
button.ecap:hover,button.ecap[aria-pressed=true]{color:var(--accent-text);background:var(--accent-soft)}
.exform{display:grid;grid-template-columns:repeat(auto-fit,minmax(calc(7ch + 24px),1fr));gap:3px;margin-bottom:4px}
.exform .evec-cell .enum{min-width:7ch;padding-right:4px}
.exform .evec-cell:has(input:disabled){opacity:.45}
.elist{display:flex;flex-direction:column;padding:2px 8px 8px}
.elist-group{display:flex;align-items:center;gap:7px;padding:8px 8px 3px;color:var(--muted);font-size:var(--fs-micro);font-weight:600;letter-spacing:.05em;text-transform:uppercase}
.eitem{display:flex;align-items:center;gap:9px;width:100%;min-height:28px;padding:2px 8px;border-radius:var(--r-md);text-align:left;font-size:var(--fs-small);transition:background var(--t-press) var(--ease)}
.eitem:hover,.eitem.hov{background:var(--hover)}
.eitem[aria-pressed="true"]{background:var(--accent-soft);color:var(--accent-text);font-weight:600}
.eitem .grow{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.eitem .faint{color:var(--muted);font:400 var(--fs-small)/1.2 var(--mono)}
.esave{display:flex;align-items:center;gap:8px;padding:4px 0}
.esave-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.esave-text b{font-weight:600;font-size:var(--fs-small);overflow-wrap:anywhere}
/* Live: buttons as chips, numbers as rows */
.echips{display:flex;flex-wrap:wrap;gap:5px;padding-bottom:2px}
.eact{display:inline-flex;align-items:center;gap:5px;max-width:100%;height:26px;padding:0 10px 0 8px;border-radius:var(--r-md);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);color:var(--text);font-size:var(--fs-small);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:box-shadow var(--t-fast) var(--ease),background var(--t-fast) var(--ease),transform var(--t-press) var(--ease),color var(--t-fast) var(--ease)}
.eact .ic{color:var(--faint)}
.eact:hover:not(:disabled){box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow)}
.eact:active:not(:disabled){transform:translateY(1px)}
.eact:disabled{opacity:.45}
.eact.done{box-shadow:inset 0 0 0 1.5px var(--acc-line);color:var(--acc)}
.eact.done .ic{color:var(--acc)}
.eact-form{flex:1 1 100%;display:flex;flex-direction:column;gap:4px;padding:8px 10px;border-radius:var(--r-lg);background:var(--well)}
.eact-form .erow{margin:0 -4px;padding:2px 4px}
.ereads{display:flex;flex-direction:column}
.eread{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 60px minmax(46px,auto) 20px;align-items:center;gap:8px;min-height:30px;padding:0 4px 0 14px;margin:0 -8px 0 -14px;border-radius:var(--r-md)}
.eread:hover{background:var(--hover)}
.eread-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:var(--fs-small);font-weight:600}
.eread-val{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:var(--text);font:600 var(--fs-small)/1.2 var(--mono);font-variant-numeric:tabular-nums}
.eread-unit{margin-left:3px;color:var(--muted);font:400 var(--fs-small)/1.2 var(--font)}
.eread canvas{display:block;width:60px;height:18px}
.eread .etool{opacity:0;transition:opacity var(--t-fast) var(--ease)}
.eread:hover .etool,.eread:focus-within .etool,.eread .etool[aria-pressed="true"]{opacity:1}
/* the changes bar: what is not kept yet with Undo all and Keep changes, then what was kept with What changed */
.ebar{position:sticky;bottom:0;z-index:3;display:flex;flex-direction:column;gap:8px;margin-top:auto;padding:10px 12px 12px 14px;background:var(--glass);border-top:1px solid var(--line);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);animation:ebar .22s cubic-bezier(.2,.9,.3,1)}
@keyframes ebar{from{transform:translateY(100%);opacity:0}}
.ebar-line{display:flex;align-items:flex-start;gap:9px;min-width:0;font-size:var(--fs-ui)}
.ebar-dot{width:8px;height:8px;margin-top:5px;border-radius:50%;flex:none;background:var(--edt);box-shadow:0 0 0 3px var(--edt-soft)}
.ebar-text{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}
.ebar-text span{color:var(--muted);font-weight:400}
.ebar-acts{display:flex;align-items:center;gap:8px}
.ebar-acts .linkbtn{margin-left:11px}
@media (max-height:650px) and (min-width:600px) and (max-width:960px){
  .ebar{flex-direction:row;align-items:center;padding:5px 12px;gap:6px;flex-wrap:wrap}
  .ebar-line{flex:1}
  .ebar-text span{display:none}
}
@media (max-height:470px) and (max-width:960px){
  .ebar{position:static}
}
@media (forced-colors:active){
  .epane :is(button,input,textarea,select,[tabindex]):focus-visible,
  .epane .enumw:focus-within{outline:2px solid Highlight;outline-offset:1px}
  .epane :is(.eswitch,.edial,.egrad-stop,.erange-track,.erange-fill,.egrad,.erng){forced-color-adjust:none}
  .epane .eswitch{background:Canvas;outline:1px solid ButtonText}
  .epane .eswitch::after{background:ButtonText}
  .epane .eswitch[aria-checked=true]{background:Highlight}
  .epane .eswitch[aria-checked=true]::after{background:HighlightText}
  .epane .erng::-webkit-slider-runnable-track{background:ButtonText}
  .epane .erng::-moz-range-track{background:ButtonText}
  .epane .erange-track{background:ButtonText}
  .epane .erange-fill{background:Highlight}
  .epane :is(.erng,.erange input)::-webkit-slider-thumb{forced-color-adjust:none;background:Highlight;outline:1px solid ButtonText}
  .epane :is(.erng,.erange input)::-moz-range-thumb{forced-color-adjust:none;background:Highlight;outline:1px solid ButtonText}
  .epane :is(.erng,.eswitch):disabled{opacity:1;outline-color:GrayText}
  .epane :is(.eseg button[aria-pressed=true],.egrad-stop.sel){outline:2px solid Highlight}
  .epane .ecurve .knob{fill:Canvas;stroke:Highlight}
  .epane .ecurve .path,.epane .ecurve .arm{stroke:ButtonText}
}
.ebar.done .ebar-dot{background:var(--acc);box-shadow:0 0 0 3px var(--acc-soft)}
.ebar.fail .ebar-dot{background:var(--rej-edge);box-shadow:0 0 0 3px var(--rej-soft)}
.echg{display:flex;flex-direction:column;gap:8px;padding:10px}
.echg-dest{display:flex;flex-direction:column;gap:1px;padding:8px 10px;border-radius:var(--r-lg);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line)}
.echg-head{display:flex;align-items:center;gap:7px;font-size:var(--fs-small);font-weight:600;color:var(--muted);min-width:0;margin-bottom:3px}
.echg-head .grow{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text)}
.echg-line{display:flex;align-items:baseline;gap:6px;min-height:22px;font-size:var(--fs-small);color:var(--muted);min-width:0}
.echg-line b{color:var(--text);font-weight:600;flex:none;max-width:48%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.echg-line .grow{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--mono);font-size:var(--fs-small)}
.echg-knob{flex-wrap:wrap;row-gap:1px}
.echg-value{font-family:var(--mono);overflow-wrap:anywhere}
.echg-color{display:inline-block;vertical-align:-2px;width:12px;height:12px;margin-right:4px;border-radius:var(--r-sm);box-shadow:inset 0 0 0 1px var(--line-strong)}
.echg-line .op{flex:none;height:16px;padding:0 5px;border-radius:var(--r-sm);font-size:var(--fs-micro);font-weight:600;letter-spacing:.03em;text-transform:uppercase;line-height:16px;background:var(--well)}
.echg-line .op.add{background:var(--acc-soft);color:var(--acc)}.echg-line .op.del{background:var(--rej-soft);color:var(--rej)}
.echg-title{display:flex;align-items:center;gap:8px;padding:2px 2px 0;font-weight:600}
.echg-title .grow{min-width:0}
.esink{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px;border-radius:var(--r-pill);background:var(--well);font-size:var(--fs-small);font-weight:600;color:var(--muted);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.esinks{display:flex;flex-wrap:wrap;gap:4px}
/* Panels */
.epanel{padding:4px 14px 12px;border-bottom:1px solid var(--line-soft);display:flex;flex-direction:column;gap:6px}
.epanel.new{animation:enew 1.6s ease-out}
@keyframes enew{from{background:var(--accent-soft)}}
.epanel-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-micro);font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.ep-stack{display:flex;flex-direction:column;gap:6px}
.ep-stack>.btn,.ep-stack>.eact{align-self:flex-start;width:auto}
.ep-row{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
.ep-h{font-weight:600;font-size:var(--fs-small);margin-top:2px}
.ep-text{color:var(--muted);font-size:var(--fs-small);white-space:pre-wrap}
.ep-sep{height:1px;background:var(--line-soft);margin:2px 0}
.ep-stat{display:flex;flex-direction:column;padding:6px 10px;border-radius:var(--r-lg);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);min-width:80px}
.ep-stack>.ep-stat:not([style]){align-self:flex-start}
.ep-stat b{font:600 var(--fs-read)/1.2 var(--mono);font-variant-numeric:tabular-nums}
.ep-stat span{color:var(--muted);font-size:var(--fs-micro);font-weight:600;letter-spacing:.05em;text-transform:uppercase}
.epanel .callout{font-size:var(--fs-small);padding:8px 10px}
.epanel .callout ul{margin-top:4px;display:flex;flex-direction:column;gap:2px}
.btn.done{border-color:var(--acc-line);color:var(--acc)}
/* empty states: one line, plus a prompt for the agent where there is nothing at all */
.eempty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:30px 20px;text-align:center;color:var(--muted)}
.eempty p{max-width:260px;font-size:var(--fs-small)}
/* Tweaks for a game with the kit that shares nothing (or whose kit is older than the editor): what the tab would hold,
   and the one button that asks the agent for it */
.eblank{gap:10px;padding:34px 22px}
.eblank .card-ico{width:44px;height:44px;border-radius:var(--r-lg);background:var(--accent-soft);color:var(--accent-text)}
.eblank b{max-width:280px;color:var(--text);font-size:var(--fs-read);font-weight:600;line-height:1.35;text-wrap:balance}
.eblank p{max-width:300px;line-height:1.5;text-wrap:pretty}
.eblank code{font-family:var(--mono);font-size:var(--fs-small);color:var(--text)}
.eblank .btn{margin-top:4px}
.eblank .btn[aria-disabled="true"]{cursor:default}
.eblank .eblank-sent{max-width:280px}
/* the object menu (Edit mode, a click on an object). Three drawings of the same rows: the card beside the object and
   the quick bar over it (both on the stage, in the window's theme), and the object's section at the top of the Scene
   tab (.einsp.om-obj). Then the Menu control's popover, which says where a click shows it. */
.om-card{position:absolute;z-index:8;width:272px;max-width:calc(100% - 16px);max-height:440px;overflow:auto;padding:0 0 8px;border-radius:var(--r-lg);background:var(--glass);color:var(--text);box-shadow:var(--pop),0 0 0 1px var(--line-strong);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);animation:drop .14s ease-out;font-size:var(--fs-small);line-height:1.45}
/* no room beside the object (a narrow stage, an object that fills the view): a sheet along the stage's edge */
.om-card.dock{left:0;right:0;bottom:0;width:auto;max-width:none;max-height:55%;border-radius:var(--r-lg) var(--r-lg) 0 0;animation:none}
.om-card.dock.dock-top{top:0;bottom:auto;border-radius:0 0 var(--r-lg) var(--r-lg)}
.om-head{display:flex;align-items:center;gap:7px;min-height:42px;padding:2px 5px 0 10px;min-width:0}
/* more rows than fit: the card scrolls inside itself and its head stays put */
.om-card.scrolls .om-head{position:sticky;top:0;z-index:2;border-radius:var(--r-lg) var(--r-lg) 0 0;background:var(--surface)}
/* rows below the fold: the card's bottom edge fades out */
.om-card.cut{-webkit-mask-image:linear-gradient(to top,transparent,var(--text) 32px);mask-image:linear-gradient(to top,transparent,var(--text) 32px)}
.om-name{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:700 var(--fs-ui)/1.2 var(--font-brand);color:var(--text)}
.om-head .grow{flex:1 1 auto}
.om-transform{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;margin:2px 8px 8px;padding:3px;border-radius:var(--r-lg);background:var(--well)}
.om-transform button{display:flex;align-items:center;justify-content:center;gap:5px;min-height:30px;font-weight:600;border-radius:var(--r-md);color:var(--muted)}
.om-transform button:hover:not(:disabled){background:var(--hover);color:var(--text)}
.om-transform button[aria-pressed=true]:not(:disabled){background:var(--accent-soft);color:var(--accent-text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.om-transform button:disabled{opacity:.45}
.om-fields{display:flex;margin:0 10px;gap:5px}
.om-fields .evec-cell{display:none;flex:1;margin:0 0 8px;padding:0 5px}
.om-fields[data-tool=move] [data-axis-mode=move],.om-fields[data-tool=rotate] [data-axis-mode=rotate],.om-fields[data-tool=scale] [data-axis-mode=scale]{display:flex}
.om-number{flex:1;min-width:0;color:var(--text);background:transparent;border:0;outline:0;text-align:right;font:500 var(--fs-small)/1.2 var(--mono)}
.om-layers{border-block:1px solid var(--line);margin:0 0 5px}
.om-layers summary,.om-hits button{display:flex;align-items:center;gap:7px;min-height:30px;width:100%;padding:0 10px;font-size:var(--fs-small);font-weight:600;cursor:pointer}
.om-layers summary{color:var(--accent-text);list-style:none}
.om-layers summary::-webkit-details-marker{display:none}
.om-layers summary span,.om-hits small{margin-left:auto;color:var(--muted);font:inherit}
.om-layers[open] summary>.ic:last-child{transform:rotate(180deg)}
.om-hits{max-height:132px;overflow:auto;padding:0 4px 4px}
.om-hits button{border-radius:var(--r-sm);padding:0 6px}
.om-hits button[aria-pressed=true]{background:var(--accent-soft);color:var(--accent-text)}
.om-hits button:hover,.om-layers summary:hover{background:var(--hover)}
.om-hits button span,.om-hits button small{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.om-ibtn{display:grid;place-items:center;flex:none;width:26px;height:26px;border-radius:var(--r-md);color:var(--muted);transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.om-ibtn:hover,.om-ibtn[aria-expanded="true"]{background:var(--hover);color:var(--text)}
.om-rule{height:1px;margin:5px 0;background:var(--line)}
.om-items{display:flex;flex-direction:column;gap:1px;padding:0 4px}
.om-gh{padding:7px 8px 2px;color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.06em;text-transform:uppercase}
.om-item{display:grid;grid-template-columns:16px minmax(0,1fr) auto;column-gap:9px;align-items:start;width:100%;padding:6px 8px;border-radius:var(--r-md);text-align:left;color:var(--text);transition:background var(--t-fast) var(--ease)}
.om-item>.ic{margin-top:2px;color:var(--accent-text)}
.om-item b{display:block;font:600 var(--fs-ui)/1.3 var(--font-ui)}
.om-item small{display:block;margin-top:1px;color:var(--muted);font-size:var(--fs-small);line-height:1.35;overflow-wrap:anywhere}
.om-item:hover{background:var(--hover)}
.om-item:focus-visible,.om-fold:focus-visible,.om-sbtn:focus-visible,.om-opt:focus-visible{outline-offset:-2px}
.om-item[aria-disabled="true"]{cursor:default}
.om-item[aria-disabled="true"]:hover{background:none}
.om-item[aria-disabled="true"] b,.om-item[aria-disabled="true"]>.ic{color:var(--faint)}
.om-item.danger b,.om-item.danger>.ic{color:var(--rej)}
.om-item.danger:hover{background:var(--rej-soft)}
.om-item.danger[aria-disabled="true"] b,.om-item.danger[aria-disabled="true"]>.ic{color:var(--faint)}
.om-item.danger[aria-disabled="true"]:hover{background:none}
.om-note{align-self:center;height:18px;padding:0 7px;border-radius:var(--r-pill);background:var(--well);color:var(--muted);font:600 var(--fs-micro)/18px var(--font-ui);white-space:nowrap}
.om-items .eact-form{margin:2px 0 4px}
.om-vals{padding:0 12px}
.om-card .erow,.om-obj .om-vals .erow{margin:0 -6px;padding:2px 6px}
.om-card .erow{grid-template-columns:minmax(64px,.7fr) minmax(0,1.3fr)}
.om-card .erow.wide{grid-template-columns:minmax(0,1fr)}
.om-card .erow::before{left:-3px}
.om-card .ep-stack{padding:2px 12px}
.om-obj>.ep-stack{padding:2px 0}
.om-fold{display:flex;align-items:center;gap:6px;width:100%;height:28px;padding:0 12px;color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui);text-align:left}
.om-fold:hover{color:var(--text)}
.om-fold>.ic{transition:transform var(--t-base) var(--ease)}
.om-fold[aria-expanded="false"]>.ic{transform:rotate(-90deg)}
.om-fold .n{margin-left:auto;font-weight:400;color:var(--faint)}
.om-items .om-fold{padding:0 8px}
.om-std{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:4px;padding:1px 8px 0}
.om-sbtn{display:inline-flex;align-items:center;gap:6px;min-width:0;height:28px;padding:0 8px;border-radius:var(--r-md);color:var(--text);font:600 var(--fs-small)/1 var(--font-ui);white-space:nowrap;box-shadow:inset 0 0 0 1px var(--line);transition:background var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.om-sbtn>.ic{color:var(--muted)}
.om-sbtn:hover{background:var(--hover);box-shadow:inset 0 0 0 1px var(--line-strong)}
.om-sbtn.wide{grid-column:1/-1}
.om-sbtn .kbd{display:inline-flex;margin:0 0 0 auto;height:18px;min-width:18px}
.om-sbtn.danger,.om-sbtn.danger>.ic{color:var(--rej)}
.om-sbtn.danger{box-shadow:inset 0 0 0 1px var(--rej-line)}
.om-sbtn.danger:hover{background:var(--rej-soft)}
.om-sbtn[aria-disabled="true"],.om-sbtn[aria-disabled="true"]>.ic{color:var(--faint);cursor:default}
.om-sbtn[aria-disabled="true"],.om-sbtn[aria-disabled="true"]:hover{background:none;box-shadow:inset 0 0 0 1px var(--line-soft)}
.om-sbtn.done,.om-sbtn.done>.ic{color:var(--acc)}
.om-quick{position:absolute;z-index:8;display:flex;align-items:center;gap:2px;height:38px;max-width:calc(100% - 8px);padding:0 5px 0 9px;border-radius:var(--r-lg);background:var(--glass);color:var(--text);box-shadow:var(--pop),0 0 0 1px var(--line-strong);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);white-space:nowrap;animation:drop .14s ease-out}
.om-quick::after{content:"";position:absolute;left:var(--px,50%);bottom:-5px;width:9px;height:9px;margin-left:-5px;background:var(--surface);box-shadow:1px 1px 0 0 var(--line-strong);transform:rotate(45deg)}
.om-quick.below::after{top:-5px;bottom:auto;transform:rotate(225deg)}
.om-quick.over::after,.om-quick.dock::after{display:none}
.om-quick.dock{left:0;right:0;bottom:0;max-width:none;border-radius:0;animation:none}
.om-quick.dock.dock-top{top:0;bottom:auto}
.om-quick .om-name{margin:0 4px 0 7px}
.om-qsep{flex:none;width:1px;height:18px;margin:0 4px;background:var(--line-strong)}
.om-qbtn{display:inline-flex;align-items:center;gap:6px;flex:none;height:28px;padding:0 10px;border-radius:var(--r-md);color:var(--text);font:600 var(--fs-ui)/1 var(--font-ui);transition:background var(--t-fast) var(--ease)}
.om-qbtn>.ic{color:var(--accent-text)}
.om-qbtn:hover{background:var(--hover)}
.om-qbtn[aria-disabled="true"],.om-qbtn[aria-disabled="true"]>.ic{color:var(--faint);cursor:default}
.om-qbtn[aria-disabled="true"]:hover{background:none}
.om-qbtn.more,.om-qbtn.more>.ic{color:var(--muted)}
.om-qbtn.more{padding:0 7px}
.om-quick.dock .om-qbtn.more{margin-left:auto}
.einsp.om-obj{padding-bottom:10px}
.om-obj .einsp-head{margin-bottom:2px}
.om-obj .om-items{padding:0;margin:0 -6px}
.om-obj .om-rule{margin:7px -10px}
.om-obj .om-vals{padding:0}
.om-obj .om-std{padding:0}
.om-obj .ecaps{margin:0 0 6px}
.om-place{position:relative;flex:none;display:flex;gap:2px}
.om-placebtn b{color:var(--text);font-weight:600}
.om-placebtn .chev{color:var(--faint);transition:transform var(--t-base) var(--ease)}
.om-placebtn[aria-expanded="true"]{background:var(--hover);color:var(--text)}
.om-placebtn[aria-expanded="true"] .chev{transform:rotate(180deg)}
.om-pop{position:absolute;z-index:40;width:332px;max-width:calc(100% - 16px);padding:8px;border-radius:var(--r-lg);background:var(--surface);color:var(--text);box-shadow:var(--pop),0 0 0 1px var(--line);animation:drop .14s ease-out}
.om-pop-title{margin:2px 6px 6px;font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.om-opt{display:grid;grid-template-columns:34px minmax(0,1fr);column-gap:10px;align-items:center;width:100%;padding:7px 8px;border-radius:var(--r-md);color:var(--text);text-align:left}
.om-opt:hover{background:var(--hover)}
.om-opt[aria-checked="true"]{background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent-line)}
.om-opt svg.d{grid-row:1/3;color:var(--muted)}
.om-opt[aria-checked="true"] svg.d{color:var(--accent-text)}
.om-opt b{font:600 var(--fs-ui)/1.3 var(--font-ui)}
.om-opt small{grid-column:2;color:var(--muted);font-size:var(--fs-small);line-height:1.35}
.om-pop-foot{margin:8px 8px 2px;color:var(--muted);font-size:var(--fs-small);line-height:1.4}
@media (prefers-color-scheme:light){:root:not([data-theme="dark"]) .om-card,:root:not([data-theme="dark"]) .om-quick{color-scheme:light;${DAY}}}
:root[data-theme="light"] .om-card,:root[data-theme="light"] .om-quick{color-scheme:light;${DAY}}
@media (pointer:coarse){.om-item,.om-sbtn,.om-fold,.om-opt{min-height:44px}.om-item{align-items:center}.om-quick{height:44px}.om-qbtn{height:36px}}
/* the toolbar switch: Play and Edit, the selected one pressed. Play carries a dot while it is the mode: green while
   the game runs, amber while it is paused (the words Playing, Paused or Editing go to a screen reader) */
.emodes .seg-btn{gap:6px;min-width:72px;justify-content:center}
.emode-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--acc)}
.emode-dot.paused{background:var(--edt)}
.emodes .seg-btn[data-key]::after{content:attr(data-key);display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 4px;border:1px solid var(--line-strong);border-radius:var(--r-sm);background:var(--surface-2);color:var(--muted);font:600 var(--fs-micro)/1 var(--font-code)}
@media (max-width:1180px),(hover:none),(pointer:coarse){.emodes .seg-btn[data-key]::after{display:none}}
/* the stage: overlay, the Edit ring and bar, pills */
.eov{position:absolute;left:0;top:0;width:100%;height:100%;z-index:3;pointer-events:none;touch-action:none}
.eov.on{pointer-events:auto;cursor:default}
.ering{position:absolute;inset:0;z-index:5;pointer-events:none;border-radius:inherit;box-shadow:inset 0 0 0 3px var(--accent-line),inset 0 0 0 8px var(--accent-soft);animation:efade .2s ease-out}
/* the stage has the keyboard (Tab walks the objects, Enter opens a menu): the ring takes the focus colour */
.eov:focus{outline:none}
.eov:focus-visible~.ering{box-shadow:inset 0 0 0 3px var(--focus),inset 0 0 0 8px var(--accent-soft)}
/* the Edit tools, in the window's toolbar while editing (nothing of them on the game): Q W E R T, World/Local, Grid,
   Snap (a popover with the three kinds), Step */
.egbar{display:flex;align-items:center;gap:4px;min-width:0}
.egseg{display:inline-flex;gap:2px;padding:2px;border-radius:var(--r-lg);background:var(--well);box-shadow:inset 0 0 0 1px var(--line);flex:none}
.egtool{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:4px;width:40px;height:28px;border-radius:var(--r-sm);color:var(--muted);transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.egtool:hover{color:var(--text);background:var(--hover)}
.egtool[aria-pressed="true"]{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.egtool[aria-pressed="true"] .ic{color:var(--accent-text)}
/* a tool or switch the selected thing cannot use: dim, the reason in its tooltip (still pressable: it works for others) */
.egtool.off{opacity:.36}
.egtool.off:hover{opacity:.6}
.egtool.off[aria-pressed="true"]{opacity:.55;background:var(--accent-soft);color:var(--accent-text)}
.egbtn.off{opacity:.45;cursor:default}
.egbtn.off:hover{background:transparent;color:var(--muted)}
.egtool .k{color:var(--muted);font:400 var(--fs-micro)/1 var(--mono)}
.egtool:hover .k{color:inherit}
.egtool[aria-pressed="true"] .k{color:inherit;opacity:.85}
@media (pointer:coarse){.egtool .k{display:none}}
.egbtn{display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 8px;border-radius:var(--r-md);color:var(--muted);font-size:var(--fs-small);font-weight:600;white-space:nowrap;flex:none;transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.egbtn:hover{background:var(--hover);color:var(--text)}
.egbtn[aria-pressed="true"]{background:var(--accent-soft);color:var(--accent-text)}
.om-place .om-toggle{padding:0 7px}
.om-place .om-placebtn{padding:0 5px}
.om-place:has(.om-toggle) .om-placebtn>.ic:first-child{display:none}
@media(max-width:760px){.om-place .om-toggle{display:none}.om-place:has(.om-toggle) .om-placebtn>.ic:first-child{display:block}}
.egsep{width:1px;height:20px;background:var(--line);flex:none;margin:0 3px}
/* Snap: one button (an accent dot while any snapping is on) and its popover */
.esnap{position:relative;flex:none}
.esnapbtn .chev{color:var(--faint);transition:transform var(--t-base) var(--ease)}
.esnapbtn[aria-expanded="true"]{background:var(--hover);color:var(--text)}
.esnapbtn[aria-expanded="true"] .chev{transform:rotate(180deg)}
.esnap-dot{width:6px;height:6px;border-radius:50%;background:var(--accent-text);flex:none}
.esnap-pop{position:absolute;top:calc(100% + 10px);left:0;z-index:40;width:258px;padding:8px 12px 10px;border-radius:var(--r-lg);background:var(--surface);color:var(--text);box-shadow:var(--pop),0 0 0 1px var(--line);animation:drop .14s ease-out}
.esnap-title{padding:2px 0 4px;color:var(--muted);font-size:var(--fs-micro);font-weight:600;letter-spacing:.06em;text-transform:uppercase}
.esnap-row{display:flex;align-items:center;gap:8px;min-height:32px}
.esnap-label{flex:1 1 auto;min-width:0;color:var(--text);font-size:var(--fs-small);font-weight:600}
.esnap-row .esel{flex:none;width:84px;font-family:var(--mono)}
.esnap-note{margin:4px 0 0;color:var(--muted);font-size:var(--fs-small)}
.esnap-more{display:none;margin-top:8px;padding-top:4px;border-top:1px solid var(--line-soft)}
.esnap-more .egspace{margin-left:auto}
.esnap-step{display:none}
/* a narrow toolbar (the window sets these): World/Local and Grid, then Step, move into the popover; then the object
   menu control keeps its value only, then its icon; then Snap is its icon (as on a phone; titles and labels stay) */
.etools-compact .egbar>.egspace,.etools-compact .egbar>.eggrid{display:none}
.etools-compact .esnap-more{display:block}
.etools-compact2 .egbar>.egstep{display:none}
.etools-compact2 .esnap-step{display:flex}
.etools-compact3 .om-placebtn .t{display:none}
.etools-compact4 .om-placebtn b{display:none}
.etools-compact5 .esnapbtn .lbl,.etools-compact5 .esnapbtn .chev{display:none}
.epill{position:absolute;left:50%;transform:translateX(-50%);z-index:7;display:inline-flex;align-items:center;gap:7px;height:28px;padding:0 12px;border-radius:var(--r-pill);font-size:var(--fs-small);font-weight:600;white-space:nowrap;pointer-events:none;box-shadow:var(--pop);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.estatus{bottom:16px;background:var(--tag);color:#fff;transition:opacity var(--t-base) var(--ease),transform var(--t-base) var(--ease)}
.estatus.off{opacity:0;transform:translate(-50%,6px)}
/* the selection (or its gizmo) is under the bottom of the stage: the pill goes to the top */
.estatus.estatus-top{bottom:auto;top:12px}
.estatus.epadbar{gap:10px 14px;max-width:calc(100% - 28px);width:max-content;height:auto;flex-wrap:wrap;justify-content:center;padding:9px 16px;border-radius:var(--r-lg)}
.epadbar b{color:var(--bar-live);max-width:100%;overflow:hidden;text-overflow:ellipsis}
.epadbar strong{margin-right:5px;padding:2px 5px;border-radius:var(--r-md);background:#ffffff24;box-shadow:inset 0 -1px #ffffff3d;font:600 var(--fs-small) var(--mono)}
.om-card .erow.pad-field{background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent-line);border-radius:var(--r-sm)}
.ehud{position:absolute;left:10px;bottom:10px;z-index:6;display:grid;grid-template-columns:auto auto;gap:2px 10px;padding:8px 11px;border-radius:var(--r-lg);background:var(--tag);color:#fff;font:600 var(--fs-small)/1.2 var(--mono);font-variant-numeric:tabular-nums;pointer-events:none;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.ehud span{opacity:.65;font-family:var(--font);font-weight:400;font-size:var(--fs-small)}
/* a knob whose change shows only while the game runs: marked while it is paused */
.erun{display:none;flex:none;color:var(--faint)}
.einactive{opacity:.55}
.einactive .elabel{color:var(--faint)}
.eseg button.dim{opacity:.55;font-style:italic}
.epane.paused .erow.needs-run .erun{display:inline-grid}
.emono{font-family:var(--mono);font-size:var(--fs-small)}
/* a narrow window: a row's label sits over its control, and both use the full width */
@media (max-width:900px){
.erow{grid-template-columns:minmax(0,1fr);row-gap:4px;padding-top:5px;padding-bottom:6px}
.erow>.elabel>.etools{position:static;transform:none;opacity:1;padding:0;background:none;pointer-events:auto}
.eread{grid-template-columns:minmax(0,1fr) 72px minmax(56px,auto) 24px}
.einsp{margin:8px 8px 4px}
}
/* a phone: the tools lose their key letters, Snap is its icon, Play and Edit are as wide as their words */
@media (max-width:560px){.egtool{width:30px}.egtool .k{display:none}.esnapbtn .lbl,.esnapbtn .chev{display:none}.emodes .seg-btn{min-width:0}}
/* the Menu control: its word goes first, then its value */
@media (max-width:900px){.om-placebtn .t{display:none}}
@media (max-width:560px){.om-placebtn b{display:none}}
</style>`;
