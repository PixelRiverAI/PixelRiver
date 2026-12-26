// The stage views of a review's items that are no still image, and the 3D viewer's shared parts. Browser code, sent as
// source text inside a page's one script (./home-page.mts, ./play-page.mts):
//   modelKit(K, nonce, urlOf)  the vendored three.js viewer loaded on first use, a studio scene, a model's framing and
//                              facts, and the small previews of models (a file list's rows, a review's strip)
//   reviewMedia(K, M, host)    one view per kind (animation, model, audio, video, font, text, palette) and an item's
//                              thumbnail for the strip
// MEDIA_CSS styles the views and their row of controls.
import { SAMPLE_GROUNDS } from './play-review.mts';
import { modelKit, reviewMedia } from './review-media.page.mjs';
import { CHECKER, TOKENS } from './ui-kit.mts';

export type { ModelFile, ModelStats, ThreeViewerParts, ModelKitParts, ModelKitFn, ReviewMediaHost, ReviewView, ReviewMediaParts, ReviewMediaFn } from './review-media.page.mjs';
// modelKit and reviewMedia live in ./review-media.page.mjs (their text ships; it is typed by its .page.d.mts).
export { modelKit, reviewMedia };

export const MEDIA_CSS = `<style>
.rv-view{position:absolute;inset:0}
.rv-view-in{position:absolute;inset:0;display:flex;overflow:auto}
.rv-view-in>.empty,.rv-view-in>.rv-fail{margin:auto}
.rv-fail{max-width:520px}
.rv-loading{position:absolute;inset:0;justify-content:center}
.rv-fitbox{margin:auto;line-height:0;border-radius:var(--r-sm);box-shadow:var(--shadow-md),0 0 0 1px var(--pane-line);${CHECKER(16)}}
.rv-anim{display:block}
.rv-anim.px{image-rendering:pixelated}
.rv-ctl{flex:none;display:flex;align-items:center;min-height:46px;padding:0 10px 0 12px;border-top:1px solid var(--line);background:var(--chrome);min-width:0}
.rv-ctl-in{flex:1 1 auto;display:flex;align-items:center;gap:6px;min-width:0;overflow-x:auto;scrollbar-width:none;padding:6px 0}
.rv-ctl-in::-webkit-scrollbar{display:none}
.rv-ctl .tsep{flex:none;width:1px;height:22px;margin:0 4px;background:var(--line)}
.rv-ctl .seg{flex:none}
.rv-ctl .seg-btn{height:26px;padding:0 9px}
.tbtn.flip .ic{transform:scaleX(-1)}
.rv-count,.rv-time{flex:none;color:var(--muted);font-size:var(--fs-ui);font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.rv-count{min-width:52px;text-align:center;color:var(--text)}
.rv-sel-out{flex:none;color:var(--muted);font-size:var(--fs-small);white-space:nowrap}
.rv-ctl .rv-sel{flex:none;height:30px;max-width:200px;padding:0 8px;border-radius:var(--r-md);border:1px solid var(--line-field);background:var(--surface-2);color:var(--text);font:inherit;font-size:var(--fs-ui)}
.rv-range{flex:none;width:150px;accent-color:var(--accent)}
.rv-range.wide{flex:1 1 160px;min-width:110px;width:auto}
.rv-3d{display:block;overflow:hidden}
.rv-3d .v3d-canvas{position:absolute;inset:0}
.rv-3d>.empty,.rv-3d>.rv-fail{position:absolute;inset:0;margin:auto;width:fit-content;height:fit-content}
.v3d-lean .lbl{display:none}
.rv-3d.v3d-lean:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.rv-ctl-in.v3d-lean{overflow:visible;flex-wrap:wrap;padding:4px 0}
.rv-ctl-in.v3d-lean .rv-range{flex:1 1 70px;min-width:60px;width:auto}
.rv-ctl-in.v3d-lean .rv-sel{flex:0 1 auto;min-width:0;max-width:150px}
.rv-3d.v3d-character{position:relative}
.v3d-rig,.v3d-bones,.v3d-front{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.v3d-front text{fill:var(--accent-text);font:700 var(--fs-small) var(--font-ui)}
.v3d-marker{position:absolute;left:0;top:0;padding:2px 7px;pointer-events:none;white-space:nowrap;color:var(--text);background:var(--chrome);border:1px solid var(--line-strong);border-radius:var(--r-sm);font:600 var(--fs-small) var(--font-ui)}
/* Keep a bright skeleton with a dark outline over the mesh, independent of the page theme. */
.v3d-rig{--bone:${TOKENS.dark.live};--joint:${TOKENS.dark.gold};--outline:${TOKENS.dark.bg}}
.v3d-bones path{fill:none;stroke-linecap:round}
.v3d-bones .v3d-outline{stroke:var(--outline);stroke-width:5;opacity:.9}
.v3d-bones .v3d-links{stroke:var(--bone);stroke-width:2.5}
.v3d-bones .v3d-leader{stroke:var(--gold);stroke-width:1.5}
.v3d-bones circle{stroke:var(--outline);stroke-width:2;fill:color-mix(in srgb,var(--bone) 40%,white)}
.v3d-bones circle.is-picked{fill:var(--joint);r:6px}
.v3d-joint-name,.v3d-joint{position:absolute;max-width:min(220px,70%);padding:5px 9px;color:var(--text);background:var(--chrome);border:1px solid var(--line-strong);border-radius:var(--r-md);font:600 var(--fs-small) var(--font-ui);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.v3d-joint-name{color:color-mix(in srgb,var(--joint) 60%,white);background:${TOKENS.dark.surface}}
.v3d-joint{pointer-events:auto;bottom:8px;left:12px;min-height:32px;cursor:pointer;max-width:min(220px,calc(100% - 140px))}
.v3d-weights{position:absolute;pointer-events:auto;bottom:8px;right:12px}
.v3d-weights[aria-pressed=true]{color:var(--accent-text);border-color:var(--accent-line);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--chrome)}
.v3d-weights-say{position:absolute;left:12px;right:12px;bottom:48px;margin:0;display:flex;flex-wrap:wrap;align-items:center;gap:4px;width:fit-content;max-width:calc(100% - 24px);padding:5px 9px;color:var(--text);background:var(--chrome);border:1px solid var(--line-strong);border-radius:var(--r-md);font:400 var(--fs-small)/1.4 var(--font-ui)}
.v3d-ramp{display:inline-block;width:56px;height:8px;border-radius:2px}
.v3d-key{display:inline-block;width:10px;height:10px;border-radius:2px}
.bn-3d{container-type:inline-size}
.bn-3d:has(.v3d-character){background:var(--stage)}
.bn-3d>.bn-camera:not(:empty){order:-1;position:relative;top:auto;left:auto;transform:none;align-self:center;margin-top:8px}
@container (max-width:460px){
  .bn-3d .bn-camera .btn span{display:none}
  .bn-3d .bn-camera .btn{padding:0 8px}
  .bn-3d .bn-camera .btn[aria-label=Skeleton] span{display:inline}
}
@container (min-width:360px) and (max-width:560px){
  .bn-3d .bn-camera .btn[data-fk=bench-pose-note] span{display:inline}
}
.bn-3d>.rv-ctl:has(.v3d-review){position:relative;left:auto;bottom:auto;transform:none;container-type:inline-size;width:min(780px,calc(100% - 24px));margin:0 auto 12px;border:1px solid var(--line);border-radius:var(--r-lg);box-shadow:var(--shadow-md)}
.bn-stage:has(.bn-facts:not(:empty)) .bn-3d>.rv-ctl:has(.v3d-review){margin-bottom:36px}
.bn-stage:has(.bn-cap:not([hidden])) .bn-3d>.rv-ctl:has(.v3d-review){margin-bottom:58px}
.rv-ctl-in.v3d-lean.v3d-review{display:grid;grid-template-areas:"action steps clock tracks rate camera" "timeline timeline timeline timeline timeline timeline";grid-template-columns:minmax(0,1fr) auto auto auto auto auto;gap:6px 12px;padding:8px 0}
.v3d-review :is(.v3d-action,.v3d-steps,.v3d-camera){display:flex;align-items:center;min-width:0}
.v3d-review .v3d-action{grid-area:action;gap:8px;font-size:var(--fs-ui);font-weight:600;color:var(--muted)}
.rv-ctl-in.v3d-review .v3d-action .rv-sel{width:100%;max-width:none}
.v3d-review .v3d-steps{grid-area:steps}
.v3d-review .v3d-steps .tbtn:nth-child(2):enabled{border-radius:50%;background:var(--accent);color:var(--accent-ink)}
.v3d-review .v3d-steps .tbtn:nth-child(2):hover:enabled{background:var(--accent-hover)}
.v3d-timeline{grid-area:timeline;min-width:0}
.rv-ctl-in.v3d-review .rv-range{display:block;width:100%;min-width:0;margin:0;height:18px;cursor:pointer}
.v3d-marks{display:flex;justify-content:space-between;position:relative;margin:0 8px;padding-top:7px;min-height:22px;color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums}
.v3d-marks:not(:empty)::before{content:'';position:absolute;inset:0 0 auto;height:4px;background:repeating-linear-gradient(90deg,var(--line-strong) 0 1px,transparent 1px 5%);border-right:1px solid var(--line-strong)}
.v3d-marks span{position:absolute;white-space:nowrap;transform:translateX(-50%)}
.v3d-marks span:first-child{left:-6px;transform:none}
.v3d-marks span:nth-child(2){left:25%}
.v3d-marks span:nth-child(3){left:50%}
.v3d-marks span:nth-child(4){left:75%}
.v3d-marks span:last-child{right:-6px;transform:none}
.v3d-review .v3d-clock{grid-area:clock;justify-self:end;font-size:var(--fs-ui);color:var(--text)}
.v3d-review .v3d-tracks{grid-area:tracks;font-size:var(--fs-small)}
.v3d-review .v3d-rate{grid-area:rate;justify-self:end}
.v3d-review .v3d-camera{grid-area:camera;justify-self:end}
/* a model with no clip: its camera's controls alone, in a bar as wide as they are */
.bn-3d>.rv-ctl:has(.v3d-still){width:fit-content;container-type:normal}
.rv-ctl-in.v3d-lean.v3d-review.v3d-still{display:flex;justify-content:center;padding:4px 0}
@container (max-width:650px){
  .rv-ctl-in.v3d-lean.v3d-review{grid-template-areas:"action action rate camera" "steps tracks clock clock" "timeline timeline timeline timeline";grid-template-columns:auto minmax(0,1fr) auto auto;gap:4px 8px}
}
@container (max-width:380px){
  .v3d-review .v3d-action span,.v3d-review .v3d-tracks,.v3d-marks span:nth-child(even){display:none}
  .rv-ctl-in.v3d-review .tbtn{padding:0;min-width:30px}
}
.rv-audio{flex-direction:column;padding:24px}
.rv-wavebox{position:relative;flex:none;width:100%;height:min(300px,72%);margin:auto 0;border-radius:var(--r-lg);background:var(--surface);box-shadow:var(--shadow),0 0 0 1px var(--pane-line);overflow:hidden}
.rv-wave{display:block;width:100%;height:100%;cursor:crosshair;touch-action:none}
.rv-vid video{margin:auto;display:block;max-width:calc(100% - 48px);max-height:calc(100% - 48px);border-radius:var(--r-md);background:#000;box-shadow:var(--shadow-md)}
.rv-doc-wrap{display:block;padding:24px}
.rv-doc,.rv-font,.rv-pal-wrap{max-width:980px;margin:0 auto;border-radius:var(--r-lg);background:var(--surface);box-shadow:var(--shadow),0 0 0 1px var(--pane-line)}
.rv-doc{padding:14px 0}
.rv-lines{font-size:var(--fs-read);line-height:1.6;user-select:none}
.tl{display:grid;grid-template-columns:58px minmax(0,1fr);gap:14px;padding:1px 22px 1px 0;cursor:pointer}
.tl:hover{background:var(--hover)}
.tl.sel{background:var(--accent-soft);box-shadow:inset 3px 0 0 var(--accent-line)}
.tn{color:var(--muted);font:var(--fs-small)/2 var(--mono);text-align:right;font-variant-numeric:tabular-nums}
.tt{white-space:pre-wrap;word-break:break-word;color:var(--text)}
.tl.h .tt{font-weight:600}
.tl.q .tt{color:var(--muted);font-style:italic}
.tl.sp .tt{font-weight:400}
.rv-font{padding:22px 26px 26px;display:flex;flex-direction:column;gap:18px;color:var(--text)}
.rf-head{display:flex;align-items:center;gap:22px;flex-wrap:wrap}
.rf-big{line-height:1}
.rf-name{display:flex;flex-direction:column;gap:2px;min-width:0}
.rf-name b{font-size:var(--fs-read)}
.rf-name span{color:var(--muted);font-size:var(--fs-small)}
.rf-row{display:flex;flex-direction:column;gap:6px;min-width:0}
.rf-chars{line-height:1.3;word-break:break-all}
.rf-size{display:grid;grid-template-columns:34px minmax(0,1fr);align-items:baseline;gap:10px}
.rf-px{color:var(--muted);font:var(--fs-small)/1.2 var(--mono);text-align:right}
.rf-line{line-height:1.25;overflow-wrap:anywhere}
.rf-size .rf-line{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rthumb-wave{display:block;width:84%;height:auto}
.rf-panels{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.rf-panel{display:flex;flex-direction:column;gap:12px;padding:16px 18px;border-radius:var(--r-lg)}
.rf-panel.light{background:${SAMPLE_GROUNDS.light[0]};color:${SAMPLE_GROUNDS.light[1]};box-shadow:inset 0 0 0 1px rgba(0,0,0,.08)}
.rf-panel.dark{background:${SAMPLE_GROUNDS.dark[0]};color:${SAMPLE_GROUNDS.dark[1]}}
.rf-game{display:flex;flex-direction:column;gap:2px}
.rf-label{font-size:var(--fs-micro);font-weight:600;letter-spacing:.08em;text-transform:uppercase;opacity:.5}
.rv-pal-view{display:flex;padding:24px}
.rv-pal-wrap{width:60%;min-width:min(100%,360px);margin:auto;padding:18px}
.rv-pal{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:8px}
.rv-pal .sw{display:flex;flex-direction:column;justify-content:flex-end;gap:1px;min-height:96px;padding:8px 10px;border-radius:var(--r-md);box-shadow:inset 0 0 0 1px rgba(0,0,0,.1)}
.rv-pal .sw b{font:600 var(--fs-ui)/1.2 var(--mono)}
.rv-pal .sw span{font-size:var(--fs-small);opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* strip thumbnails of the other kinds, with a small kind badge */
.rthumb canvas,.rthumb video{display:block;width:100%;height:100%;object-fit:contain;pointer-events:none}
.rthumb canvas.px{image-rendering:pixelated}
.rthumb-ico{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;width:100%;height:100%;color:var(--muted)}
.rthumb-ico img{display:block;width:100%;height:100%;object-fit:contain}
.rthumb-cap{font-size:var(--fs-small);font-weight:600;font-variant-numeric:tabular-nums}
.rthumb-font{display:grid;place-items:center;width:100%;height:100%;font-size:var(--fs-display);line-height:1;color:var(--text)}
.rthumb-text{display:block;width:100%;height:100%;padding:30px 9px 7px;font:var(--fs-small)/1.35 var(--mono);color:var(--muted);white-space:pre;overflow:hidden;text-align:left}
.rthumb-pal{display:grid;grid-template-columns:repeat(6,1fr);width:100%;height:100%}
.rthumb-pal i{display:block}
@media (max-width:900px){
.rv-ctl{min-height:42px;padding:0 6px 0 8px}
.rv-ctl .lbl,.rv-sel-out.idle,.rv-facts{display:none}
.rv-range{width:96px}
.rv-ctl .rv-sel{max-width:118px}
.rf-chars{font-size:var(--fs-head)!important}
.rv-audio{padding:12px 10px}
.rv-wavebox{height:min(220px,80%)}
.rv-doc-wrap{padding:10px}
.rv-font{padding:16px;gap:14px}
.rf-panels{grid-template-columns:1fr}
.rf-big{font-size:var(--fs-display)!important}
.rv-pal-view{padding:10px}
.rv-pal-wrap{width:100%}
.rv-pal{grid-template-columns:repeat(auto-fill,minmax(84px,1fr))}
.rv-pal .sw{min-height:72px}
}
@media (max-width:520px){
.rv-zoom{display:none}
.tl{grid-template-columns:40px minmax(0,1fr);gap:10px}
}
</style>`;
