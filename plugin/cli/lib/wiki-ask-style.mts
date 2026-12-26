// The wiki viewer's asking styles (./wiki-ask.page.mjs draws the DOM they dress): the selection bubble, the heading
// tools and the gutter's ✎, the composer as the right panel or a sheet, the pins and margin notes, Requests and its
// cards, the draft dots and the subject's bar and highlights. Kit tokens only, dark first (the panel's washes are the
// brand's violet and cyan at their token strengths). Home (./home-page.mts) puts them in its page after the media
// module's (./wiki-media-style.mts).
import { NIGHT } from './note-kit.mts';
import { CHECKER } from './ui-kit.mts';

export const WIKI_ASK_CSS = `<style>
:where(.wk-slot,.wk-bubble,.wk-pins,.wk-reqlist,.wk-askend,.wk>.snap) :where(button){margin:0;padding:0;border:0;border-radius:0;background:none;color:inherit;font:inherit;text-align:inherit;cursor:pointer}
:where(.wk-gut,.wk-hx,.wk-draftdot,.wk-pin){margin:0;padding:0;border:0;background:none;color:inherit;font:inherit;cursor:pointer}
:where(.wk-slot,.wk-reqlist,.wk-askend,.wk>.snap) :where(h2,h3,p,blockquote,ol,ul){margin:0}
:where(.wk-slot,.wk-reqlist,.wk-askend) :where(ol,ul){padding:0;list-style:none}
:where(.wk-slot,.wk-reqlist,.wk-askend) :where(button,a,textarea):disabled{cursor:default}
.wk-panelhost{position:static}
.sheet.wk-slot{font-size:var(--fs-ui);container-type:inline-size}
.sheet.wk-panel{position:fixed;inset:auto;z-index:4;margin:0;width:340px;max-width:calc(100vw - 32px);max-height:calc(100dvh - var(--top-h) - 2 * var(--sp-4));border-color:var(--line);background-color:var(--surface-1);background-image:radial-gradient(130% 60% at 100% 0%,var(--wash-a),transparent 62%),radial-gradient(110% 50% at 0% 100%,var(--wash-b),transparent 60%);box-shadow:var(--shadow-lg),0 0 0 1px var(--pane-line);transition:opacity var(--t-base) var(--ease),transform var(--t-base) var(--ease)}
.sheet.wk-panel[open]{animation:sheet var(--t-base) var(--ease)}
.sheet.wk-panel.is-leaving{opacity:0;transform:translateX(18px)}
.sheet.wk-bsheet{background-color:var(--surface-1);background-image:radial-gradient(130% 60% at 100% 0%,var(--wash-a),transparent 62%)}
.sheet.wk-bsheet.is-t{inset:auto 0 0;margin:0 auto;width:100vw;max-width:100vw;height:auto;max-height:72dvh;border-width:1px 0 0;border-radius:var(--r-lg) var(--r-lg) 0 0}
.sheet.wk-bsheet.is-p{margin:0;width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;border:0;border-radius:0}
@media (max-height:500px){.sheet.wk-bsheet.is-t{height:100dvh;max-height:100dvh;border-width:0;border-radius:0}}
.wk-slot .sheet-head{flex:none;padding:var(--sp-4) var(--sp-3) var(--sp-3) var(--sp-5)}
.wk-slot .sheet-title{font:700 var(--fs-title)/1.25 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.wk-slot-body{position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:var(--sp-3);padding:var(--sp-4) var(--sp-5);overflow:auto;overscroll-behavior:contain;outline:none}
.wk-slot .sheet-foot{flex:none;gap:var(--sp-2);padding:var(--sp-3) var(--sp-5) max(var(--sp-3),env(safe-area-inset-bottom));border-top:1px solid var(--line-soft);background:transparent}
.wk-slot .kbd{margin-left:var(--sp-1)}
.wk-draftline{display:flex;flex-wrap:wrap;align-items:center;gap:6px var(--sp-2);padding:var(--sp-2) var(--sp-3);border-radius:var(--r-md);background:var(--surface-2);color:var(--muted);font-size:var(--fs-small)}
.wk-draftline:empty{display:none}
.wk-draftline>.ic{color:var(--accent-text)}
.wk-draftline .linkbtn{margin-left:auto;padding:2px 6px;font-size:var(--fs-small);color:var(--text)}
.wk-replacing{display:flex;align-items:flex-start;gap:var(--sp-2);padding:var(--sp-2) var(--sp-3);border-radius:var(--r-md);background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-2);box-shadow:inset 0 0 0 1px var(--edt-line);color:var(--text);font-size:var(--fs-small);line-height:1.45}
.wk-replacing:empty{display:none}
.wk-replacing>.ic{flex:none;margin-top:2px;color:var(--edt)}
.wk-where-chip{display:inline-flex;align-items:center;gap:6px;align-self:flex-start;max-width:100%;min-height:30px;padding:0 4px 0 10px;border-radius:var(--r-pill);background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line);color:var(--text);font:600 var(--fs-small)/1.3 var(--font-ui)}
.wk-where-chip>.ic{flex:none;color:var(--accent-text)}
.wk-chip-t{min-width:0;padding:5px 0;overflow-wrap:anywhere}
.wk-where-chip:not(:has(.wk-chip-x)){padding-right:12px}
.wk-where-chip .wk-chip-x{flex:none;min-height:26px;padding:0 8px;border-radius:var(--r-pill);color:var(--accent-text)}
.wk-quotebox:empty{display:none}
.wk-quote{position:relative;padding:var(--sp-2) 40px var(--sp-2) var(--sp-3);border-left:3px solid var(--line-strong);border-radius:0 var(--r-md) var(--r-md) 0;background:var(--surface-2);color:var(--muted);font-size:var(--fs-ui);line-height:1.5}
.wk-quote p{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.wk-quote .wk-quote-x{position:absolute;right:6px;top:6px;width:26px;min-height:26px;height:26px}
.wk-trim{margin-top:var(--sp-1);color:var(--faint);font-size:var(--fs-small)}
.wk-kinds{display:flex;width:100%}
.wk-kinds .seg-btn{flex:1 1 auto;justify-content:center;min-width:0;height:32px;padding:0 4px;cursor:pointer}
.wk-kinds .seg-btn[aria-checked="true"]{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.wk-field{display:flex;flex-direction:column}
.wk-field .field-label{margin-bottom:var(--sp-2);color:var(--text);font-size:var(--fs-ui)}
.ta.wk-words{min-height:120px;max-height:40dvh;font-size:var(--fs-read);line-height:1.55;background:var(--bg)}
.wk-count{align-self:flex-end;margin-top:var(--sp-1);color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums}
.wk-count:empty{display:none}
.wk-attachbox:empty,.wk-context:empty,.wk-err:empty{display:none}
.wk-attach{display:grid;grid-template-columns:72px minmax(0,1fr);gap:var(--sp-2) var(--sp-3);align-items:center;padding:var(--sp-2);border-radius:var(--r-md);background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line)}
.wk-attach-pic{display:block;width:72px;height:72px;object-fit:contain;border-radius:var(--r-sm);box-shadow:0 0 0 1px var(--pane-line);${CHECKER(8)}}
.wk-attach-pic.px{image-rendering:pixelated}
.wk-attach-ic{display:grid;place-items:center;width:72px;height:48px;border-radius:var(--r-sm);background:var(--surface-3);color:var(--muted)}
.wk-attach-t{display:flex;flex-direction:column;gap:4px;min-width:0;font-size:var(--fs-ui)}
.wk-attach-t b{font-weight:600;overflow-wrap:anywhere}
.wk-attach-at{white-space:nowrap}
.wk-attach-t .wk-attach-k{display:inline-block;margin-right:var(--sp-1);vertical-align:-2px;color:var(--accent-text)}
.wk-attach-t .code{align-self:flex-start;max-width:100%;overflow-wrap:break-word;font-size:var(--fs-small)}
.wk-path>span{display:inline-block;max-width:100%;overflow-wrap:anywhere}
.wk-attach-act{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:var(--sp-2)}
.wk-gone{display:flex;align-items:center;gap:6px;color:var(--edt);font-size:var(--fs-small)}
.wk-gone[hidden]{display:none}
.wk-err{flex:none;padding:0 var(--sp-5) var(--sp-3)}
.wk-err-t{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0}
.wk-err-act{display:flex;flex-wrap:wrap;gap:var(--sp-2)}
.wk-hint{color:var(--muted);font-size:var(--fs-small);line-height:1.45}
.wk-send{min-height:var(--h-lg);padding:0 var(--sp-4)}
.wk-foot>.grow{display:none}
.wk-foot>.wk-send{margin-left:auto}
.wk-send .kbd{border-color:rgba(255,255,255,.28);background:rgba(255,255,255,.14);color:var(--accent-ink)}
.wk-send:disabled .kbd{border-color:currentColor;background:transparent;color:inherit;opacity:.6}
.wk-foot.wk-fold-key .wk-send .kbd,.wk-foot.wk-fold-words .wk-send-to{display:none}
.btn-primary.wk-send.is-sent{background:var(--acc);color:var(--acc-ink);box-shadow:none;opacity:1}
.wk-draw path{stroke-dasharray:24;animation:closing-draw .4s var(--ease) .05s backwards}
.wk-bubble{position:absolute;z-index:8;display:flex;align-items:center;gap:2px;max-width:calc(100vw - 16px);padding:4px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--glass);box-shadow:var(--shadow-lg);-webkit-backdrop-filter:blur(14px) saturate(1.2);backdrop-filter:blur(14px) saturate(1.2);transform-origin:50% 100%;animation:lpop var(--t-fast) var(--ease)}
.wk-bubble.is-below{transform-origin:50% 0}
.wk-bubble .tb{height:34px;cursor:pointer}
.wk-bubble .tb .ic{color:var(--accent-text)}
.wk-gut{position:absolute;z-index:3;display:grid;place-items:center;width:28px;height:28px;border-radius:var(--r-md);color:var(--faint);opacity:0;pointer-events:none;transition:opacity var(--t-fast) var(--ease),color var(--t-fast) var(--ease),background var(--t-fast) var(--ease)}
.wk-gut.is-on{opacity:1;pointer-events:auto;transition-delay:.35s,0s,0s}
.wk-gut:hover{color:var(--text);background:var(--hover)}
.wk-hx{display:inline-grid;place-items:center;width:28px;height:28px;margin-left:var(--sp-2);border-radius:var(--r-md);color:var(--faint);vertical-align:middle;opacity:0;transition:opacity var(--t-fast) var(--ease),color var(--t-fast) var(--ease),background var(--t-fast) var(--ease)}
.wk-hx-hash{position:absolute;margin:0;transform:translateX(calc(-100% - var(--sp-2)))}
@media (width < 1100px) and (pointer:fine){.wk-hx-hash{position:static;order:1;margin-left:var(--sp-2);transform:none}.wk-hx-ask{order:2}.wk-h:has(>.wk-meter)>.wk-hx-hash{display:none}}
.wk-h.wk-dotted>.wk-hx-hash{position:static;order:1;margin-left:var(--sp-2);transform:none}
.wk-h.wk-dotted:not(:has(>.wk-meter))>.wk-hx-ask{order:2}
.wk-prose :is(h2,h3):hover>.wk-hx{opacity:1;transition-delay:.35s,0s,0s}
.wk-prose :is(h2,h3):focus-within>.wk-hx{opacity:1;transition-delay:0s}
.wk-hx:hover,.wk-hx:focus-visible{color:var(--text);background:var(--hover)}
.wk-asking{position:absolute;z-index:1;width:2px;border-radius:var(--r-pill);background:var(--accent-text);box-shadow:var(--glow-violet);pointer-events:none}
.wk-asking.is-wash{width:6px;background:var(--accent-soft);box-shadow:inset 2px 0 0 var(--accent-text)}
.wk-asking[hidden]{display:none}
::highlight(wk-ask),::highlight(wk-pin),::highlight(wk-see){background-color:var(--accent-soft);color:var(--text)}
::highlight(wk-req){text-decoration:underline dotted var(--line-strong);text-underline-offset:4px}
.wk-pins,.wk-draftdot,.wk-hx,.wk-gut,.wk-prose aside.wk-side[data-wk-m]{-webkit-user-select:none;user-select:none}
.wk-pins{position:absolute;z-index:2;display:flex;flex-direction:column;align-items:flex-start;gap:var(--sp-2);transition:opacity var(--t-base) var(--ease)}
.wk-pins.one.m-note{flex-direction:row;gap:10px}
.wk-pinrow{display:flex;flex:none;gap:22px}
.wk-pins.m-disc .wk-pinrow{flex-direction:column;align-items:center;gap:22px}
.wk-pins.m-chip{position:static;flex-direction:row;flex-wrap:wrap;margin:var(--sp-2) 0 var(--sp-4)}
.wk-pins.m-chip .wk-pinrow{flex-wrap:wrap;gap:var(--sp-2)}
.wk-pins.is-fig{z-index:3}
.wk-pins.is-fig.is-row .wk-pinrow{flex-direction:row;align-items:center}
.wk:has(.wk-panel[open]) [data-wk-m]{opacity:0;pointer-events:none}
.wk-pin{--wk-tone:var(--line-field);position:relative;display:inline-flex;align-items:center;justify-content:center;gap:3px;flex:none;min-width:26px;height:26px;padding:0 7px;border-radius:var(--r-pill);background:var(--surface-1);box-shadow:inset 0 0 0 2px var(--wk-tone),var(--shadow-sm);color:var(--text);font:700 var(--fs-small)/1 var(--font-ui);font-variant-numeric:tabular-nums;white-space:nowrap;transition:transform var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.wk-pin::after{content:"";position:absolute;inset:-9px}
.wk-pin:hover{transform:translateY(-1px);box-shadow:inset 0 0 0 2px var(--wk-tone),var(--shadow-md)}
.wk-pin.s-seen,.wk-mnote.s-seen,.wk-req.s-seen{--wk-tone:var(--info)}
.wk-pin.s-working,.wk-mnote.s-working,.wk-req.s-working{--wk-tone:var(--edt)}
.wk-pin.s-fixed,.wk-mnote.s-fixed,.wk-req.s-fixed{--wk-tone:var(--acc)}
.wk-pin.s-question,.wk-mnote.s-question,.wk-req.s-question{--wk-tone:var(--tgt)}
.wk-pin.s-question{padding:0 9px 0 7px;background:linear-gradient(var(--tgt-soft),var(--tgt-soft)),var(--surface-1);color:var(--tgt)}
.wk-pin-w,.wk-pin-y,.wk-pin-t{display:none}
.wk-pins.m-chip .wk-pin{height:44px;min-width:44px;padding:0 14px 0 12px;gap:8px}
.wk-pins.m-chip .wk-pin::after{inset:0}
.wk-pins.m-chip .wk-pin-w{display:inline;color:var(--muted);font-weight:600}
.wk-pins.m-chip .wk-pin.s-question .wk-pin-w{color:var(--tgt)}
.wk-pins.is-page.m-chip{max-width:100%}
.wk-pins.is-page.m-chip .wk-pinrow{flex-direction:column;align-items:flex-start;max-width:100%}
.wk-pins.is-page.m-chip .wk-pin{flex-wrap:wrap;justify-content:flex-start;align-content:center;max-width:100%;height:auto;min-height:var(--h-touch);padding:var(--sp-2) var(--sp-4) var(--sp-2) var(--sp-3);gap:2px 6px;border-radius:var(--r-lg);line-height:1.35;white-space:normal;text-align:left}
.wk-pins.is-page.m-chip .wk-pin-y{display:inline;color:var(--muted);font-weight:600}
.wk-pins.is-page.m-chip .wk-pin-w::before{content:"·";margin-right:6px;color:var(--faint)}
.wk-pins.is-page.m-chip .wk-pin-qm{display:none}
.wk-pins.is-page.m-chip .wk-pin-t{display:block;flex:1 0 100%;min-width:0;overflow:hidden;color:var(--text);font-weight:400;text-overflow:ellipsis;white-space:nowrap}
.wk-pin.is-fresh{animation:fresh 1.4s ease-out}
.wk-pin.bump,.st.bump{animation:wk-bump .45s var(--ease-pop)}
@keyframes wk-bump{40%{transform:scale(1.12)}}
.wk-pin-ok{color:var(--acc);animation:closing-pop .5s var(--ease-pop)}
.wk-pinmore{color:var(--muted)}
.wk-mnote{--wk-tone:var(--line-field);display:none;flex:1 1 auto;min-width:0;padding:1px 0 2px var(--sp-3);border-left:2px solid var(--wk-tone);color:var(--muted);font-size:var(--fs-small);line-height:1.45;cursor:pointer;transition:color var(--t-fast) var(--ease)}
.wk-pins.m-note .wk-mnote{display:block}
.wk-mnote:hover{color:var(--text)}
.wk-mnote .st{height:20px;margin-bottom:3px;padding:0 8px}
.wk-mnote-w{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.wk-pins.m-l .wk-mnote-w,.wk-pins.m-l .wk-mnote-q{-webkit-line-clamp:1}
.wk-mnote-q{margin-top:2px;color:var(--text);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.wk-mnote .wk-mnote-a{margin:2px 0 0 -6px;padding:2px 6px;color:var(--tgt)}
.wk-mnote .wk-mnote-a:hover{color:var(--tgt);background:var(--tgt-soft)}
.wk-draftdot{position:absolute;z-index:2;display:grid;place-items:center;width:20px;height:20px;border-radius:50%}
.wk-draftdot::before{content:"";width:10px;height:10px;border-radius:50%;box-shadow:inset 0 0 0 2px var(--accent-text);transition:transform var(--t-fast) var(--ease-pop)}
.wk-draftdot::after{content:"";position:absolute;inset:-12px}
.wk-draftdot:hover::before{transform:scale(1.3)}
.wk-draftdot-t{position:absolute;right:calc(100% + 4px);top:50%;padding:2px 6px;border-radius:var(--r-sm);background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--accent-line);color:var(--accent-text);font:600 var(--fs-micro)/1.2 var(--font-ui);white-space:nowrap;pointer-events:none;opacity:0;transform:translateY(-50%);transition:opacity var(--t-fast) var(--ease)}
.wk-draftdot:is(:hover,:focus-visible) .wk-draftdot-t{opacity:1}
.wk-draftdot.is-chip{position:relative;display:inline-flex;align-items:center;gap:6px;width:auto;height:auto;min-height:30px;margin:var(--sp-1) 0 var(--sp-3);padding:0 12px 0 10px;border-radius:var(--r-pill);background:var(--surface-1);box-shadow:inset 0 0 0 1px var(--accent-line)}
.wk-draftdot.is-chip::after{inset:0}
.wk-draftdot.is-chip .wk-draftdot-t{position:static;padding:0;background:none;box-shadow:none;font-size:var(--fs-small);opacity:1;transform:none}
.wk-reqs .wk-slot-body{gap:var(--sp-4);background:var(--bg);box-shadow:inset 0 1px 0 var(--line-soft)}
.wk-reqs-tools{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);padding:var(--sp-3) var(--sp-4) var(--sp-3) var(--sp-5)}
.wk-scope .seg-btn{cursor:pointer;font-variant-numeric:tabular-nums}
.wk-backdraft{display:flex;align-items:center;gap:var(--sp-2);width:100%;min-height:44px;padding:var(--sp-2) var(--sp-3);border-radius:var(--r-md);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--accent-line);color:var(--text);text-align:left}
.wk-backdraft>.ic{color:var(--accent-text)}
.wk-backdraft-t{display:flex;flex-direction:column;min-width:0}
.wk-backdraft-t b{font-weight:600}
.wk-backdraft-t span{color:var(--muted);font-size:var(--fs-small);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wk-filter{display:flex;align-items:center;gap:var(--sp-2);color:var(--muted);font-size:var(--fs-small)}
.wk-filter .linkbtn{margin-left:auto}
.wk-noreqs{display:flex;flex-direction:column;align-items:center;gap:var(--sp-3);padding:var(--sp-6) var(--sp-4);border:1px dashed var(--line-strong);border-radius:var(--r-lg);color:var(--muted);text-align:center;line-height:1.5}
.wk-noreqs-ic{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--surface-2);color:var(--faint)}
.wk-group{display:flex;flex-direction:column;gap:var(--sp-2)}
.wk-group-h{display:flex;align-items:center;gap:6px}
.wk-group.is-q .wk-group-h{color:var(--tgt)}
.wk-group.is-done .disclose{margin:0;width:100%;cursor:pointer}
.wk-cards{display:flex;flex-direction:column;gap:var(--sp-3)}
.wk-older{color:var(--faint);font-size:var(--fs-small);text-align:center}
.wk-reqlist{display:flex;flex-direction:column;gap:var(--sp-3)}
.wk-req{--wk-tone:var(--line-field);position:relative;overflow:hidden;gap:var(--sp-2);padding:var(--sp-3) var(--sp-3) var(--sp-3) var(--sp-4);background:var(--surface-1);outline:none;transition:border-color var(--t-base) var(--ease),box-shadow var(--t-base) var(--ease)}
.wk-req:focus-visible{border-color:var(--focus);box-shadow:var(--glow-cyan)}
.wk-req.s-question{border-color:var(--tgt-line)}
.wk-req.is-at{border-color:var(--accent-line);animation:fresh 1.4s ease-out}
.wk-req-where{flex:1 1 auto;min-width:0;margin-top:3px;color:var(--text);font-weight:600;line-height:1.3;overflow-wrap:anywhere;text-decoration:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
a.wk-req-where:hover{color:var(--link);text-decoration:underline;text-underline-offset:3px}
.st.s-withdrawn{background:transparent;box-shadow:inset 0 0 0 1px var(--line);color:var(--faint)}
.wk-steps{display:flex;align-items:center;max-width:168px;margin:2px 0}
.wk-steps i{flex:none;width:8px;height:8px;border-radius:50%;background:var(--surface-3)}
.wk-steps i.on{background:var(--muted)}
.wk-steps i.now{width:10px;height:10px;background:var(--surface-1);box-shadow:0 0 0 2px var(--wk-tone)}
.wk-steps b{flex:1 1 auto;min-width:8px;height:1px;background:var(--line)}
.wk-steps b.on{background:var(--line-field)}
.wk-stepend{flex:none;display:grid;place-items:center;width:18px;height:18px;border-radius:50%;background:var(--wk-tone);color:var(--surface-1)}
.wk-req.s-wontfix .wk-stepend{background:var(--surface-3);color:var(--muted)}
.wk-req.s-withdrawn .wk-stepend{background:transparent;box-shadow:inset 0 0 0 1px var(--line);color:var(--faint)}
.wk-req-line{color:var(--muted);font-size:var(--fs-ui)}
.wk-why{color:var(--text)}
.wk-req-q{padding:1px 0 1px var(--sp-3);border-left:3px solid var(--line-strong);color:var(--muted);font-size:var(--fs-ui);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.ntext.wk-req-w{font-size:var(--fs-read);line-height:1.5;-webkit-line-clamp:3}
.ntext.wk-req-w.is-open{display:block;-webkit-line-clamp:unset}
.wk-req .wk-more{align-self:flex-start;margin:-4px 0 0 -6px;padding:2px 6px}
.wk-req-pic{overflow:hidden;box-shadow:0 0 0 1px var(--pane-line)}
.wk-req-pic .nthumb{max-height:200px;background:var(--stage);transition:transform var(--t-base) var(--ease)}
.wk-req-pic:hover .nthumb{transform:scale(1.02)}
.wk-req-pic.is-fit{display:flex;justify-content:center;background:var(--stage)}
.wk-req-pic .nthumb.is-fit{max-width:100%;height:auto;max-height:none;aspect-ratio:auto;border-radius:0;background:transparent}
.wk-req-pic .nthumb.px{image-rendering:pixelated}
.wk-req-pic:hover .nthumb.is-fit{transform:none}
.wk-req .thread{gap:var(--sp-2)}
.wk-req .reply{line-height:1.45}
.wk-req .reply-head .st{height:20px;padding:0 8px}
.reply.is-you{align-self:flex-end;width:auto;max-width:88%;background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line)}
.reply.is-you .reply-body{text-align:right}
.reply.is-you .reply-head{flex-direction:row-reverse}
.wk-nudge{align-items:flex-start;line-height:1.45}
.wk-nudge b{white-space:nowrap}
.wk-answer{display:flex;flex-direction:column;gap:var(--sp-2)}
.wk-askq{padding-left:var(--sp-3);border-left:3px solid var(--tgt-line);color:var(--text);font-size:var(--fs-read);line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
.wk-quick{display:flex;flex-wrap:wrap;gap:6px}
.wk-quick .chip{cursor:pointer}
.wk-answer .field-label{margin:var(--sp-1) 0 0}
.wk-answer .ta{min-height:64px;background:var(--surface-1)}
.wk-answer-foot{display:flex;align-items:center;gap:var(--sp-2)}
.wk-confirm{scroll-margin:var(--sp-3);display:flex;flex-direction:column;gap:var(--sp-2);padding:var(--sp-3);border-radius:var(--r-md);background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--edt-line)}
.wk-confirm p{color:var(--text);font-weight:600}
.wk-req-act,.wk-confirm-act{display:flex;flex-wrap:wrap;gap:var(--sp-2)}
.wk-req-act .btn-quiet{color:var(--text)}
.wk-landed::before{content:"";position:absolute;left:0;right:0;top:0;height:2px;background:var(--strip)}
.wk-landed.is-drawing::before{transform-origin:left;animation:wk-strip .4s var(--ease) both}
@keyframes wk-strip{from{transform:scaleX(0)}}
.wk-req.is-drawing .st.s-fixed .ic{animation:closing-pop .5s var(--ease-pop)}
.wk-askend:empty{display:none}
.wk-endreqs{display:flex;flex-direction:column;gap:var(--sp-3);margin:0 0 var(--sp-6)}
.wk-endreqs-h .disclose{height:auto;min-height:32px;color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase;cursor:pointer}
.wk-endreqs-h .disclose>.ic:first-child{color:var(--acc)}
.wk>.snap{position:fixed;inset:0;z-index:40;overscroll-behavior:contain}
@media (min-width:1100px){.wk.wk-roomy :is(.wk-wide,.wk-bleed,.wk-span){width:100%;max-width:100%;margin-left:0;margin-right:0}}
.snap.wk-px .spic-in img{image-rendering:pixelated}
.wk .snap .sstage{color-scheme:dark;${NIGHT};background:var(--bg);color:var(--text)}
.wk[data-ground="dark"] .snap .spic-in{background:var(--stage)}
.wk[data-ground="light"] .snap .spic-in{background:#fff}
.snap.wk-fit{--wk-kit-w:auto;--wk-kit-h:auto}
.snap.wk-fit .spic-in img{width:var(--wk-kit-w)!important;height:var(--wk-kit-h)!important}
.wk .snap .pt-nomark{overflow:visible;white-space:normal;text-overflow:clip}
.wk .snap .pts:not(:has(>.pt+.pt)) :is([data-fk^="up-"],[data-fk^="down-"]){display:none}
.wk .snap .sstage>.tools{flex-wrap:wrap;height:auto;min-height:var(--tools-h);padding-block:var(--sp-1);row-gap:var(--sp-1);overflow:visible}
.wk .snap .tools>.hint{flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;text-align:right}
.wk .snap .sscroll{scroll-padding-top:56px}
.wk .snap .sscroll .sec-head{position:sticky;top:0;z-index:2;margin:-16px -18px 4px;padding:16px 18px 8px;background:var(--chrome)}
@media (max-width:900px) and (orientation:landscape){.wk .snap{grid-template-columns:minmax(0,1fr) min(var(--panel-w),max(15rem,42vw));grid-template-rows:auto minmax(0,1fr);grid-template-areas:"shead shead" "sstage sside"}.wk .snap .sside{max-height:none;border-top:0;border-left:1px solid var(--line)}.wk .snap :is(.slbl,.sthis){display:none}}
@media (max-height:560px){.wk .snap .sscroll>.sec{padding:var(--sp-2) var(--sp-3) var(--sp-3)}.wk .snap .sscroll>.sec:first-child{display:flex;align-items:center;gap:var(--sp-2)}.wk .snap .sscroll>.sec:first-child>.field-label{flex:none;margin:0}.wk .snap .sscroll .sec-head{margin:calc(-1 * var(--sp-2)) calc(-1 * var(--sp-3)) var(--sp-1);padding:var(--sp-2) var(--sp-3) var(--sp-1)}.wk .snap .sscroll{scroll-padding-top:48px}.wk .snap .sfoot{padding:var(--sp-2) var(--sp-3)}}
@media (max-width:520px){.wk .snap .shead{gap:var(--sp-2);padding-left:var(--sp-3)}.wk .snap .shead :is(.card-ico,.st-sub){display:none}.wk .snap .shead h2{flex:1 1 auto;min-width:0;white-space:normal;overflow:hidden;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}.wk .snap .tools .tsep{display:none}}
@media (max-width:360px){.wk .snap .sstage>.tools{padding-inline:var(--sp-1);column-gap:var(--sp-1)}.wk .snap .tools [data-kind] .mbadge{display:none}}
.wk:has(>.snap:not([hidden]))>.toasts,.wk:has(>.wk-overlay .wk-lt)>.toasts{z-index:45}
@container (max-width:330px){.wk-send .kbd{display:none}.wk-slot :is(.wk-slot-body,.sheet-foot,.wk-err){padding-left:var(--sp-4);padding-right:var(--sp-4)}}
@media (hover:none) and (pointer:coarse){:is(.wk-slot,.wk-reqlist,.wk-askend,.wk .snap) .kbd{display:none}}
@media (pointer:coarse){
.wk-bubble .tb{height:44px}
.wk-hx-ask{opacity:1;width:44px;height:44px;margin-left:0}
.wk-hx-hash{display:none}
.wk-where-chip .wk-chip-x{min-height:44px}
.wk-quote .wk-quote-x{width:44px;height:44px;min-height:44px}
.wk-quote{min-height:calc(var(--h-touch) + 12px);padding-right:calc(var(--h-touch) + 8px)}
.wk-scope .seg-btn,.wk-kinds .seg-btn{height:var(--h-touch)}
.wk-quick .chip,.wk-send{min-height:var(--h-touch)}
:is(.wk-slot,.wk-reqlist,.wk-askend) :is(.linkbtn,.disclose){min-height:var(--h-touch)}
a.wk-req-where{position:relative;z-index:1;padding-block:14px;margin-block:-11px -14px}
.wk-endreqs-h .disclose{min-height:var(--h-touch)}
.wk-draftdot.is-chip{min-height:var(--h-touch)}
.wk .snap .tools .seg-btn,.wk .snap .tbtn{min-width:var(--h-touch);height:var(--h-touch);justify-content:center}
.wk .snap .pt-head{min-height:var(--h-touch)}
.wk .snap .pt-head .btn-icon{height:var(--h-touch);min-height:var(--h-touch)}
.wk .snap .grip{width:24px;height:var(--h-touch)}
.wk .snap .kindbtn{height:var(--h-touch);line-height:var(--h-touch)}
.wk .snap .chips.sm .chip{min-width:var(--h-touch);min-height:var(--h-touch);justify-content:center}
.wk .snap .sscroll{scroll-padding-top:72px}
.wk .snap .name-input{height:var(--h-touch)}
}
</style>`;
