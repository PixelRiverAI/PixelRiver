// The styles of an approval's page (./review-result.mts), after the pick's (RECIPE_CSS in ./review-take.mts), with the
// art viewer's and the colour picker's, which its stage is made with.
import { ART_VIEWER_CSS } from './art-viewer.mts';
import { COLOUR_PICKER_CSS } from './colour-picker.mts';
import { CHECKER } from './ui-kit.mts';

/** The approval's own styles, after the pick's (RECIPE_CSS in ./review-take.mts). */
export const RESULT_CSS = `<style>
.is-result .rk-col{padding-bottom:16px}
.rk-appr{display:grid;grid-template-columns:minmax(0,1fr) clamp(272px,29%,320px);gap:22px;margin-top:18px;align-items:start}
.rk-decision{display:grid;min-width:0;gap:18px;grid-template-columns:minmax(0,1fr)}
.rk-decision .rk-rec,.rk-decision .rk-aside input,.rk-decision .rk-only b{min-width:0}
.rk-decision .rk-only{flex-wrap:wrap;gap:6px}
.rk-decision .rk-only .rk-fail{flex-basis:100%}
.rk-decision .btn{max-width:100%;white-space:normal;overflow-wrap:anywhere;height:auto;min-height:var(--h-lg);padding-block:7px}
.rk-look{display:flex;flex-direction:column;gap:12px;min-width:0;padding:14px 16px 16px;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1)}
.rk-look h3{margin:0;font-size:13px}
.rk-look .rk-3d-in{height:clamp(220px,min(48vh,92vw),520px)}
.rk-look .v3d-lean .tbtn .lbl{display:inline}
.rk-look .rv-ctl-in.v3d-lean{justify-content:center}
.rk-sound{display:flex;flex-direction:column;height:clamp(200px,34vh,320px);border:1px solid var(--line);border-radius:var(--r-md);overflow:hidden}
.rk-sound>.rv-audio{position:relative;inset:auto;flex:1 1 auto;min-height:0;padding:0}
.rk-sound .rv-wavebox{height:100%;border-radius:0;box-shadow:none}
.rk-clip{display:inline-flex;align-items:center;gap:8px}
.rk-clip-n{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.rk-meas{margin-left:8px;font:400 12px/1.3 var(--font-ui);color:var(--muted)}
.rk-val{color:var(--muted)}
.rk-dot{display:inline-block;flex:none;width:7px;height:7px;margin-top:6px;border-radius:50%;background:var(--rej)}
.rk-fail{color:var(--rej)}
.rk-verdict .rk-says{display:inline-flex;align-items:center;gap:6px}
.rk-rec section{padding:0 0 16px}
.rk-rec section+section{padding-top:16px;border-top:1px solid var(--line)}
.rk-rec h3{margin:0 0 6px;font:700 13px/1.3 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.rk-rec p{margin:6px 0 0;font-size:13px;max-width:60ch}
.rk-checks{list-style:none;margin:6px 0;padding:0;display:grid;gap:6px;font-size:13px}
.rk-checks li{display:flex;gap:8px;align-items:flex-start}
.rk-measures{flex:1;min-width:0;overflow-wrap:anywhere}
.rk-measures summary{cursor:pointer}
.rk-measures summary>span+span{display:block;color:var(--accent-text);font-size:var(--fs-small);margin:3px 0}
.rk-measures .rk-sd-checks{padding:8px 0 0;color:var(--muted);font-weight:400}
.rk-tk{display:inline-flex;align-items:center;justify-content:center;flex:none;width:17px;height:17px;border-radius:50%;border:1.5px solid var(--acc-line);color:var(--acc);margin-top:1px}
.rk-checks li.no{color:var(--rej);font-weight:600}
.rk-checks li.no .rk-tk{border-color:var(--rej-edge);background:var(--rej-edge);color:#fff}
.rk-verdict{padding:14px;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-sm)}
.rk-return{margin:0 0 10px;color:var(--text);font-weight:600}
.rk-verdict .rk-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px 8px}
.rk-verdict .rk-row .btn{flex:1 1 auto;padding-inline:10px}
.rk-says{flex:1 1 270px;min-width:0;overflow-wrap:anywhere;font-size:13px;color:var(--muted)}
.rk-says .ic{flex:none}.rk-only .rk-fail{min-width:0;overflow-wrap:anywhere}
.is-result .av:has(.cp:not([hidden])){grid-template-columns:minmax(0,1fr);grid-template-areas:"top" "stage" "bar"}
.is-result .av-grounds:has(.cp:not([hidden])){flex-wrap:wrap;align-items:flex-start;max-width:232px}
.is-result .av-grounds .cp{position:static;max-width:100%;margin-top:6px}
.rk-only{display:flex;gap:10px;align-items:flex-start;margin:0 0 12px;font-size:13px}
.rk-only .ic{flex:none;color:var(--rej);margin-top:2px}
.rk-aside{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
.rk-aside label{font-size:13px;color:var(--muted)}
.rk-aside input{flex:1 1 280px;max-width:520px;height:var(--h-md);padding:0 10px;border:1px solid var(--line-strong);border-radius:var(--r-md);background:var(--surface-2);color:var(--text);font:inherit}
.is-result .rk-sits li{padding:0}
.rk-st{position:relative;display:flex;flex-direction:column;gap:2px;width:100%;height:100%;margin:0;padding:8px 14px 8px 16px;border:0;border-radius:inherit;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background var(--t-fast) var(--ease)}
.rk-st:hover{background:var(--hover)}
.rk-st[aria-expanded="true"]{background:var(--press);box-shadow:inset 0 -2px 0 var(--accent-line)}
.rk-st b{display:inline-flex;align-items:center;gap:5px}
.rk-who{display:inline-grid;place-items:center;width:15px;height:15px;border-radius:50%;background:var(--edt-soft);color:var(--edt)}
.rk-who.is-agent{background:transparent;border:1px dashed var(--info-line);color:var(--info)}
.rk-sd{margin:10px 0 0;padding:12px 16px 14px;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-sm);animation:rk-sd-in var(--t-base) var(--ease)}
@keyframes rk-sd-in{from{opacity:0;transform:translateY(-4px)}}
.rk-sd-top{display:flex;align-items:center;gap:10px;margin:0 0 8px}
.rk-sd-top h3{margin:0;font:700 14px/1.3 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.rk-sd-tip{flex:1;min-width:0;color:var(--muted);font-size:12px}
.rk-sd-step+.rk-sd-step{margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
.rk-sd-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;font-size:12.5px}
.rk-sd-is{display:inline-flex;align-items:center;height:20px;padding:0 7px;border:1px solid var(--line-strong);border-radius:var(--r-sm);background:var(--surface-2);color:var(--muted);font:600 11px/1 var(--font-ui);letter-spacing:.02em}
.rk-sd-who{display:inline-flex;align-items:center;gap:5px;color:var(--muted)}
.rk-sd-says{font-weight:600}
.rk-sd-says.t-done{color:var(--acc)}.rk-sd-says.t-bad{color:var(--rej)}.rk-sd-says.t-you{color:var(--edt)}.rk-sd-says.t-later,.rk-sd-says.t-skipped{color:var(--faint)}
.rk-sd-n{margin-left:auto;font:600 12px/1 var(--font-code);color:var(--muted);font-variant-numeric:tabular-nums}
.rk-sd-body{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px 28px;margin-top:10px}
.rk-sd-facts{display:grid;gap:8px;min-width:180px}
.rk-sd-facts:empty{display:none}
.rk-sd-kv .rk-val,.rk-sd-checks .rk-val{color:var(--text);font-variant-numeric:tabular-nums}
.rk-sd-checks{margin:0}
.rk-checks li.is .rk-tk{border-style:dashed;border-color:var(--line-strong)}
.rk-sd-err{display:flex;gap:6px;align-items:flex-start;margin:0;max-width:60ch;color:var(--rej);font-size:12.5px}
.rk-sd-err .ic{flex:none;margin-top:2px}
.rk-sd-pics{display:flex;flex-wrap:wrap;gap:8px}
.rk-sd-pic{display:grid;place-items:center;width:64px;height:64px;padding:3px;border:1px solid var(--line);border-radius:var(--r-md);overflow:hidden;color:inherit;${CHECKER(8)};transition:transform var(--t-fast) var(--ease-pop),border-color var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease)}
button.rk-sd-pic{cursor:zoom-in}
button.rk-sd-pic:hover{transform:translateY(-2px);border-color:var(--accent-line);box-shadow:var(--glow-violet)}
.rk-sd-pic.is-named{display:inline-flex;align-items:center;gap:6px;width:auto;max-width:220px;height:36px;padding:0 10px;background:var(--surface-2);font-size:12.5px;font-weight:600;text-decoration:none}
.rk-sd-pic.is-named span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rk-sd-pic.is-cur{border-color:var(--accent-line);box-shadow:0 0 0 1px var(--accent-line)}
.rk-sd-pic img{display:block;max-width:100%;max-height:100%;object-fit:contain}
.rk-sd-pic img.px{image-rendering:pixelated}
@media (max-height:760px),(max-width:1100px){
 .is-result .rk-col{padding:12px 16px}.is-result .rk-sits{margin-top:10px}.is-result .rk-st{padding-block:6px}
 .rk-appr{gap:14px;margin-top:12px}.rk-look{padding:10px;gap:8px}.rk-decision{gap:12px}
 .rk-rec section{padding:0 0 8px}.rk-rec section+section{padding-top:8px}.rk-rec section:last-child{padding-bottom:0}
 .is-result .av-stage{height:clamp(200px,calc(100dvh - 344px),52vh)}
}
@media (max-width:820px){.rk-parts{flex-wrap:nowrap;overflow-x:auto}.rk-parts .rk-sd-pic{flex:none}.rk-appr{grid-template-columns:minmax(0,1fr);gap:10px}.rk-verdict{padding:10px}
 .is-result .av-stage{height:clamp(156px,calc(100dvh - 472px),44vh)}}
@media (max-width:560px){.is-result .rk-sits li{flex:1 1 104px}.is-result .av-stage{height:clamp(156px,calc(100dvh - 570px),68vw)}}
${ART_VIEWER_CSS}
${COLOUR_PICKER_CSS}
</style>`;
