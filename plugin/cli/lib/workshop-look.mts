// The Workshop's closer look (./workshop-look.page.mjs): its styles, one string Home's page carries after the Workshop's,
// from the UI kit's tokens. A dialog over the page, nearly its whole size; the whole screen at a phone's width. The art
// viewer inside it (./art-viewer.mts, its styles in Home's sheet already) takes the room left under the head.
export { workshopLook } from './workshop-look.page.mjs';
export type { WsLookApi, WsLookFn, WsLookItem } from './workshop-look.page.mjs';

/** The look's styles, in their own `<style>` tag. */
export const WORKSHOP_LOOK_CSS = `<style>
.ws-look-btn{display:inline-flex;flex:none;padding:0;border:0;border-radius:var(--r-sm);background:none;cursor:zoom-in;transition:box-shadow var(--t-fast) var(--ease)}
.ws-look-btn:hover{box-shadow:0 0 0 2px var(--line-strong)}
.ws-look-btn:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.ws-look-go{align-self:flex-end;flex:none}
.ws-look{box-sizing:border-box;width:min(1240px,calc(100vw - 48px));height:min(900px,calc(100dvh - 48px));max-width:none;max-height:none;padding:0;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1);color:var(--text);box-shadow:var(--shadow-lg);overflow:hidden}
.ws-look[open]{display:flex;flex-direction:column}
.ws-look::backdrop{background:var(--overlay)}
.ws-look-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 12px 10px 16px;border-bottom:1px solid var(--line)}
.ws-look-title{flex:0 1 auto;min-width:0;font-size:var(--fs-read);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ws-look-steps{display:flex;align-items:center;gap:6px;flex:1 1 240px;min-width:0}
.ws-look-strip{display:flex;gap:6px;min-width:0;padding:3px;overflow-x:auto;scrollbar-width:thin}
.ws-look-item{display:inline-flex;flex:none;padding:0;border:0;border-radius:var(--r-sm);background:none;cursor:pointer;opacity:.6;transition:opacity var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.ws-look-item:hover{opacity:1}
.ws-look-item[aria-current="true"]{opacity:1;box-shadow:0 0 0 2px var(--accent-line)}
.ws-look-item:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.ws-look-n{margin-left:auto;color:var(--muted);font-size:var(--fs-small)}
.ws-look-head>.btn-quiet{flex:none}
.ws-look-body{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;padding:12px 16px 16px}
.ws-look-body>.av{flex:1 1 auto;min-height:0;grid-template-rows:auto minmax(0,1fr)}
.ws-look-body .av-stage{align-self:stretch;height:auto;min-height:200px}
.ws-look-body .av-top{display:none}
.ws-look-say{margin:auto;font-size:var(--fs-ui)}
.ws-look-text{display:flex;flex-direction:column;gap:8px;flex:1 1 auto;min-height:0}
.ws-look-file{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px}
.ws-look-name{min-width:0;font:600 var(--fs-ui)/1.3 var(--font-code);overflow-wrap:anywhere}
.ws-look-path{min-width:0;flex:1 1 100%;padding:6px;font:500 var(--fs-ui)/1.4 var(--font-code)}
.ws-look-cut{margin:0;font-size:var(--fs-small)}
.ws-look-pre{flex:0 1 auto;min-height:0;margin:0;padding:12px 14px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--well);color:var(--code);font:400 var(--fs-small)/1.55 var(--font-code);white-space:pre;tab-size:2;overflow:auto;overscroll-behavior:contain}
.ws-look-pre:focus-visible{outline:none;border-color:var(--focus);box-shadow:var(--glow-cyan)}
.ws-look-3d{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;border:1px solid var(--line);border-radius:var(--r-md);background:var(--stage);overflow:hidden}
.ws-look-3d-in{position:relative;flex:1 1 auto;min-height:200px}
.ws-look-3d .rv-ctl{min-height:40px;padding:0 6px;min-width:0}
@media (max-width:560px){.ws-look-body>.av{grid-template-rows:auto minmax(0,1fr) auto}}
@media (max-width:760px){
.ws-look{width:100vw;height:100dvh;margin:0;border:0;border-radius:0}
.ws-look-head{padding:8px 10px}
.ws-look-body{padding:10px}
}
</style>`;
