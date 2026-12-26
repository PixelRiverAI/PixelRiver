import { CHECKER } from './ui-kit.mts';

// The Workshop's CSS (its pages: ./workshop.page.mjs and the modules beside it), one string Home's page carries. Every
// class it defines starts `ws-` (Home's CSS is one document: the kit's `.seg`, `.chip`, `.toast`, `.bar` and `.plain` are
// taken). Colours and sizes are the kit's tokens (ui-kit.mts); `--thumb` is the size of a take in the river, set smaller
// by the river's script until its columns fit.
export const WORKSHOP_CSS = `<style>
#workshop:empty{display:none}
.home .ws-link .num{background:var(--edt);color:var(--edt-ink);font-weight:700}
.ws{min-height:100dvh;font-size:var(--fs-ui);line-height:1.45}
.ws a:not(.btn){color:inherit}
.ws-brand{font-family:var(--font-brand);font-weight:700;letter-spacing:-.02em;word-spacing:-.22em}
.ws-plain{font:400 var(--fs-ui)/1.3 var(--font-ui);letter-spacing:0;word-spacing:0;color:var(--muted)}
.ws-tnum{font-variant-numeric:tabular-nums}
/* the area's top bar: night in both themes, the strip under it */
.ws-bar{position:sticky;top:0;z-index:40;background:var(--bar-bg);color:var(--bar-text)}
.ws-bar::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--strip)}
.ws-bar-in{display:flex;align-items:center;gap:14px;height:52px;padding:0 20px}
.ws-home{display:inline-flex;align-items:center;gap:12px;min-width:0;color:var(--bar-strong);text-decoration:none;border-radius:var(--r-md)}
.ws-home .pr-mark{flex:none}
.ws-game{font:700 15px/1 var(--font-brand);color:var(--bar-strong);letter-spacing:-.02em;word-spacing:-.2em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:28ch}
.ws-nav{display:flex;gap:2px;margin-left:8px}
.ws-nav a{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border-radius:var(--r-md);color:var(--bar-text);text-decoration:none;font-weight:600}
.ws-nav a:hover{color:var(--bar-strong);background:var(--bar-fill)}
.ws-nav a.is-on{color:var(--bar-strong);background:var(--bar-fill);box-shadow:inset 0 0 0 1px var(--bar-line)}
.ws-nav .ws-n{min-width:18px;height:18px;padding:0 5px;border-radius:var(--r-pill);background:var(--edt);color:var(--edt-ink);font:700 var(--fs-micro)/18px var(--font-ui);text-align:center}
.ws-off{padding:8px 20px;background:var(--edt-soft);color:var(--edt);font-weight:600}
/* the ask mark: the one mark that says "this asks your agent" */
.ws-ask{display:inline-flex;align-items:center;justify-content:center;flex:none;width:22px;height:20px;border-radius:var(--r-sm);border:1px dashed currentColor}
.ws-btn-ask{border-style:dashed;border-color:var(--info-line);color:var(--info);background:linear-gradient(var(--info-soft),var(--info-soft)),var(--surface-1)}
.ws-btn-ask:hover:not(:disabled){border-style:solid;border-color:var(--info);background:linear-gradient(var(--info-soft),var(--info-soft)),var(--surface-2)}
.ws-btn-ask .ws-ask{width:auto;height:auto;border:0}
.ws-page{max-width:1720px;margin:0 auto;padding:20px 20px 40px}
.ws-head{display:flex;justify-content:space-between;align-items:center;gap:24px;margin-bottom:14px}
.ws-head h1{display:flex;align-items:baseline;gap:12px;margin:0;font-size:var(--fs-head)}
.ws-seg{display:inline-flex;flex:none;border:1px solid var(--line-strong);border-radius:var(--r-md);overflow:hidden}
.ws-seg button{border:0;background:var(--surface-1);color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui);padding:7px 11px;cursor:pointer}
.ws-seg button+button{border-left:1px solid var(--line)}
.ws-seg button[aria-pressed="true"]{background:var(--surface-3);color:var(--text)}
.ws-eyebrow{margin:0;font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.ws-eyebrow span{text-transform:none;letter-spacing:0;font-weight:400;color:var(--faint)}
/* a picture on the checker */
.ws-pic{position:relative;display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:var(--r-sm);overflow:hidden;background-color:var(--check-a);background-image:linear-gradient(45deg,var(--check-b) 25%,transparent 25%,transparent 75%,var(--check-b) 75%),linear-gradient(45deg,var(--check-b) 25%,transparent 25%,transparent 75%,var(--check-b) 75%);background-size:8px 8px;background-position:0 0,4px 4px}
.ws-pic img{display:block;width:100%;height:100%;object-fit:contain;image-rendering:pixelated}
.ws-pic.is-smooth img{image-rendering:auto}
.ws-pic.is-none{background:var(--surface-2);color:var(--faint)}
.ws-pic.is-mesh{background:var(--surface-2);color:var(--muted)}
.ws-pic.is-mesh>span{display:inline-flex}
.ws-3d{display:flex;flex-direction:column;width:100%;min-width:0;margin:0 0 10px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--stage);overflow:hidden}
.ws-3d-in{position:relative;height:clamp(150px,calc(var(--dock-h,60vh) - 165px),340px)}
.ws-3d .rv-ctl{min-height:40px;padding:0 6px;min-width:0}
.ws-turn{display:inline-flex;padding:0;border:0;border-radius:var(--r-sm);background:none;cursor:pointer}
.ws-turn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.ws-job{display:flex;align-items:center;gap:3px;width:max-content;margin-top:2px;color:var(--muted);font-size:var(--fs-micro);font-variant-numeric:tabular-nums;white-space:nowrap}.ws-job.is-running,.ws-job.is-waiting{color:var(--info)}.ws-job.is-unclear{color:var(--rej);font-weight:600}.ws-job.is-expired{color:var(--faint)}
.ws-steps .ws-job{grid-column:2 / -1;margin:0}
.ws-price{display:inline-flex;align-items:center;gap:4px;width:max-content;font-variant-numeric:tabular-nums;white-space:nowrap}.ws-price.is-paid{color:var(--edt)}.ws-price .ws-paid{width:13px;height:13px}.ws-chip.ws-price{color:var(--text)}
.ws-cross{display:inline-flex;align-items:center;gap:5px;width:max-content;margin:0;color:var(--faint);font-size:var(--fs-small);font-variant-numeric:tabular-nums}.ws-cross.is-paid{color:var(--edt)}.ws-cross[hidden]{display:none}.ws-cross .ws-paid{width:14px;height:14px}
.ws-cand{display:inline-flex;align-items:center;gap:4px;width:max-content;margin:0;color:var(--warn-text,var(--edt));font-size:var(--fs-micro);font-weight:600}
/* the marks: a filled tick is the owner's, a dashed one the agent's; the flag and amber the owner's turn, cyan the agent's */
.ws-mark{display:inline-flex;align-items:center;justify-content:center;flex:none;width:20px;height:20px;border-radius:50%;background:var(--surface-1)}
.ws-mark.m-you-ok{background:var(--acc);color:var(--acc-ink)}
.ws-mark.m-agent-ok{border:1.5px dashed var(--acc);color:var(--acc)}
.ws-mark.m-pin{border:1.5px solid var(--acc);color:var(--acc)}
.ws-mark.m-hole{width:12px;height:12px;border:1.5px solid var(--line-field);background:var(--bg)}
.ws-mark.m-aside,.ws-mark.m-cancel,.ws-mark.m-done{border:1.5px solid var(--line-field);color:var(--faint)}
.ws-mark.m-aside::before{content:"";width:8px;height:1.5px;border-radius:1px;background:currentColor}
.ws-mark.m-you{background:var(--edt);color:var(--edt-ink)}
.ws-mark.m-agent{border:1.5px dashed var(--info);color:var(--info)}
.ws-mark.m-live{border:1.5px solid var(--info);color:var(--info)}
.ws-mark.m-unclear,.ws-mark.m-stuck{border:1.5px dashed var(--rej-edge);color:var(--rej)}
.ws-mark.m-picked{background:var(--accent-text);color:var(--surface-1)}
.ws-mark.m-picked-agent{border:1.5px dashed var(--accent-line);color:var(--accent-text)}
.ws-mark.m-none{border:1.5px dashed var(--line-strong)}
.ws-flag{display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 7px;border-radius:var(--r-sm);font:700 var(--fs-micro)/1 var(--font-ui);white-space:nowrap}
.ws-flag.t-warn,.ws-flag.t-rej{background:var(--edt);color:var(--edt-ink)}
.ws-flag.t-info{background:var(--info);color:var(--bar-bg)}
:root[data-theme="light"] .ws-flag.t-info{color:#fff}
@media (prefers-color-scheme:light){:root:not([data-theme="dark"]) .ws-flag.t-info{color:#fff}}
.ws-who{display:inline-flex;align-items:center;color:var(--muted);vertical-align:-2px}
.ws-faildot{display:inline-block;flex:none;width:7px;height:7px;border-radius:50%;background:var(--rej-edge);margin-right:5px;vertical-align:1px}
.ws-bad{color:var(--rej)}
.ws-chip{display:inline-flex;align-items:center;gap:4px;max-width:100%;height:18px;padding:0 6px;border-radius:var(--r-sm);border:1px solid var(--tgt-line);background:linear-gradient(var(--tgt-soft),var(--tgt-soft)),var(--surface-1);color:var(--text);font:500 var(--fs-micro)/1 var(--font-ui);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ws-chip b{font-weight:600;color:var(--accent-text)}
.ws-chip.is-link{text-decoration:none;cursor:pointer}.ws-chip.is-link:hover{border-color:var(--accent-line)}
.ws-chip.is-quiet{border-color:var(--line);background:var(--surface-1);color:var(--muted)}
.ws-chips{display:flex;flex-wrap:wrap;align-items:center;gap:3px;margin:5px 0 0}
.ws-usual{position:relative;height:6px;border-radius:99px;background:var(--surface-3)}
.ws-usual i{position:absolute;left:0;top:0;bottom:0;border-radius:99px;background:linear-gradient(90deg,var(--stream-b),var(--live))}
.ws-usual b{position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--muted);border-radius:1px}
/* ---------- the Library ---------- */
.ws-bars{display:grid;grid-template-columns:3fr 2fr;gap:16px 20px;margin-bottom:18px}
.ws-wbar h2{display:flex;align-items:center;gap:8px;margin:0 0 8px;font-size:14px}
.ws-wbar.t-warn h2{color:var(--edt)}.ws-wbar.t-info h2{color:var(--info)}
.ws-count{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border:1px solid currentColor;border-radius:99px;font:700 var(--fs-micro)/1 var(--font-ui)}
.ws-wcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.ws-wmore{display:inline-flex;align-items:center;justify-content:center;min-height:60px;border:1px dashed var(--line-strong);border-radius:var(--r-lg);background:none;color:var(--muted);font:600 var(--fs-ui)/1 var(--font-ui);cursor:pointer}
.ws-wmore:hover{color:var(--text);background:var(--hover)}
.ws-wcard{display:flex;gap:11px;align-items:center;min-height:60px;min-width:0;padding:8px 10px 8px 14px;border:1px solid var(--w-line);border-radius:var(--r-lg);background:linear-gradient(var(--w-soft),var(--w-soft)),var(--surface-1);box-shadow:inset 3px 0 var(--w-ink);color:var(--text);text-decoration:none;transition:transform var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease)}
.ws-wcard.t-warn,.ws-wcard.t-rej{--w-line:var(--edt-line);--w-soft:var(--edt-soft);--w-ink:var(--edt)}
.ws-wcard.t-info{--w-line:var(--info-line);--w-soft:var(--info-soft);--w-ink:var(--info)}
.ws-wcard:hover{transform:translateY(-1px);box-shadow:inset 3px 0 var(--w-ink),var(--shadow-sm)}
.ws-wtext{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.ws-wname{display:block;min-width:0;font-size:var(--fs-ui);line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ws-wdo{font-size:var(--fs-small);font-weight:600;line-height:1.25;color:var(--w-ink);white-space:nowrap}
.ws-wsub{font-size:var(--fs-small);color:var(--muted);line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ws-fan{display:inline-flex;flex:none;padding:0 4px}
.ws-fan .ws-pic{box-shadow:0 0 0 1px var(--line-strong),var(--shadow-sm);transition:transform var(--t-base) var(--ease)}
.ws-fan .ws-pic+.ws-pic{margin-left:-9px}
:is(.ws-wcard,.ws-pulled):is(:hover,:focus-visible) .ws-fan .ws-pic:first-child{transform:rotate(-6deg)}
:is(.ws-wcard,.ws-pulled):is(:hover,:focus-visible) .ws-fan .ws-pic:last-child:not(:first-child){transform:rotate(6deg)}
.ws-ico{display:inline-flex;align-items:center;justify-content:center;flex:none;width:44px;height:44px;border-radius:8px;background:var(--surface-2)}
.ws-ico.t-info{color:var(--info)}.ws-ico.t-rej{color:var(--rej)}.ws-ico.t-warn{color:var(--edt)}
.ws-kinds{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
/* Asset Library. Keep the picture and the review action together, even for a group with a single asset. */
.ws-assets{max-width:1500px;margin:6px auto 0;padding:0 clamp(0px,2vw,28px)}
.ws-asset-head,.ws-asset-tools,.ws-asset-search,.ws-asset-tabs,.ws-asset-tabs button,.ws-asset-group h2,.ws-asset-state{display:flex;align-items:center}
.ws-asset-head{gap:14px;flex-wrap:wrap}
.ws-asset-head h1{margin:0;font-size:26px;line-height:1.3}
.ws-asset-count{font-size:var(--fs-small);color:var(--muted)}
.ws-asset-tools{margin-left:auto;gap:9px}
.ws-asset-select,.ws-asset-search{height:36px;min-width:0;border-radius:var(--r-md);border:1px solid var(--line-strong);background:var(--surface-1);color:var(--text)}
.ws-asset-select{padding:0 9px;font:500 var(--fs-ui)/1 var(--font-ui);cursor:pointer}
.ws-asset-search{gap:9px;padding:0 10px;color:var(--muted);width:clamp(215px,20vw,320px)}
.ws-asset-search input{flex:1;border:0;min-width:0;outline:0;background:none;padding:0;font:inherit;color:var(--text)}
.ws-asset-search input::placeholder{color:var(--muted)}
.ws-asset-search:focus-within{border-color:var(--accent-line);box-shadow:0 0 0 2px var(--accent-soft)}
.ws-asset-tabs{gap:clamp(12px,2vw,26px);margin-top:16px;border-bottom:1px solid var(--line);overflow-x:auto;scrollbar-width:thin}
.ws-asset-tabs button{border:0;border-bottom:2px solid transparent;padding:12px 0;gap:7px;white-space:nowrap;color:var(--muted);background:none;cursor:pointer;font:600 var(--fs-ui)/1.35 var(--font-ui)}
.ws-asset-tabs button:focus-visible{outline-offset:-2px}
.ws-asset-tabs button:hover,.ws-asset-tabs button[aria-pressed="true"]{color:var(--text)}
.ws-asset-tabs button[aria-pressed="true"]{border-color:var(--accent-line)}
.ws-asset-tabs button span,.ws-asset-group h2 span{font:600 var(--fs-small)/1.5 var(--font-ui);font-variant-numeric:tabular-nums;color:var(--muted)}
.ws-asset-tabs button span{padding:0 6px;background:var(--surface-3);border-radius:var(--r-pill)}
.ws-asset-tabs [data-filter="assets-owner"] span{color:var(--edt);background:var(--edt-soft)}
.ws-asset-tabs [data-filter="assets-agent"] span{color:var(--info);background:var(--info-soft)}
.ws-asset-results{display:grid;grid-template-columns:minmax(0,1fr);gap:28px;margin-top:22px}
.ws-asset-group h2{font-size:16px;gap:9px;margin:0 0 12px}
.ws-asset-grid{display:grid;align-items:start;grid-template-columns:repeat(auto-fill,minmax(min(100%,264px),1fr));gap:18px}
.ws-asset-grid .ws-wname{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;white-space:normal;overflow-wrap:anywhere}
.ws-asset{min-width:0;position:relative;border-radius:var(--r-lg);background:var(--surface-1);box-shadow:0 0 0 1px var(--line-strong),var(--shadow-sm);transition:box-shadow var(--t-fast) var(--ease)}
.ws-asset:hover,.ws-asset:focus-within{box-shadow:0 0 0 1px var(--accent-line),0 6px 18px var(--accent-soft)}
.ws-asset-link{display:block;border-radius:inherit;text-decoration:none}
.ws-asset-stage{display:flex;position:relative;align-items:center;justify-content:center;border-radius:var(--r-lg) var(--r-lg) 0 0;overflow:hidden;aspect-ratio:1.6;min-height:166px;max-height:265px;color:var(--muted);${CHECKER(24)}}
.ws-asset-stage::before{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at center,transparent,var(--surface-2));opacity:.78}
.ws-asset-stage .ws-pic{max-height:76%;max-width:76%;background:none}
.ws-asset-stage>.ow-cover{position:absolute;inset:0;width:100%;height:100%;aspect-ratio:auto}
.ws-asset-model{width:100%;height:100%;object-fit:contain;background:var(--stage);image-rendering:auto}
.ws-asset-frame,.ws-asset-motion{display:flex}
.ws-asset-frame .ws-pic{max-height:none;max-width:none}
.ws-asset-motion{position:absolute;top:10px;right:10px;border-radius:50%;padding:5px;background:var(--surface-1);color:var(--muted)}
.ws-asset-stage>.ic{position:relative}
.ws-asset-stage img{filter:drop-shadow(0 4px 5px rgba(0,0,0,.12))}
.ws-asset-takes{display:flex;align-items:center;justify-content:center;width:92%;gap:3%}
.ws-asset-takes .ws-pic{max-width:30%}
.ws-asset-state{position:absolute;top:10px;left:10px;gap:6px;font:600 var(--fs-small)/1.1 var(--font-ui);padding:5px 8px;border-radius:var(--r-md);background:var(--surface-1);box-shadow:0 0 0 1px var(--line)}
.ws-asset-state i{width:6px;height:6px;border-radius:50%;background:currentColor}
.ws-asset-state.t-warn{color:var(--edt)}.ws-asset-state.t-acc{color:var(--acc)}.ws-asset-state.t-info{color:var(--info)}.ws-asset-state.t-rej{color:var(--rej)}
.ws-asset-copy{display:grid;gap:4px;padding:14px;line-height:1.3;border-top:1px solid var(--line)}
.ws-asset:has(.ws-asset-ask) .ws-asset-copy{padding-right:119px}
.ws-asset-copy>*{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ws-asset-copy b{font-size:15px}.ws-asset-copy .ws-tnum{font-size:var(--fs-small);color:var(--muted)}
.ws-asset-ask{position:absolute;bottom:19px;right:12px}
@media(max-width:950px){
.ws-assets{padding:0}
.ws-asset-head{gap:8px}
.ws-asset-tools{width:100%}
.ws-asset-search{flex:1}
.ws-asset-grid{gap:14px;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr))}
.ws-asset-ask span{display:none}
.ws-asset:has(.ws-asset-ask) .ws-asset-copy{padding-right:62px}
}
@media(max-width:660px){
.ws-asset-tools{display:grid;grid-template-columns:1fr 1fr 1.1fr;gap:7px}
.ws-asset-select{width:100%;padding:0 5px;font-size:var(--fs-small)}
.ws-asset-search{width:100%;grid-column:1/-1}
.ws-asset-tabs{margin-top:8px;gap:0 14px;flex-wrap:wrap}
.ws-asset-tabs button{font-size:var(--fs-small);padding:10px 0;gap:4px}
.ws-asset-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 10px}
.ws-asset-grid>.ws-wcard{grid-column:1/-1}
.ws-asset-stage{min-height:0;aspect-ratio:1.08;padding-top:20px}
.ws-asset-frame{transform:scale(.72)}
.ws-asset-state{top:7px;left:7px;font-size:var(--fs-micro)}
.ws-asset-copy{padding:10px}.ws-asset-copy b{font-size:14px}
.ws-asset-ask{bottom:8px;right:6px;padding:0;min-width:38px;min-height:38px}
.ws-asset:has(.ws-asset-ask) .ws-asset-copy{padding-right:48px}
}
@media(max-width:759px){
.ws-bar .ws-bar-in{display:grid;height:auto;grid-template-columns:auto minmax(0,1fr) auto;gap:8px 6px;padding:8px 12px 10px}
.ws-bar .ws-nav{margin:0}
.ws-bar .ws-nav a{padding:0 7px}
.ws-bar .ws-newrun{grid-row:1;grid-column:3;justify-self:end}
.ws-bar .ws-rule{grid-column:1/3;grid-row:2;margin-left:0;gap:6px}
.ws-bar .ws-rule .ws-rule-now .ws-rule-words{display:inline}
.ws-bar .ws-rule .ws-btn-ask{padding:0 8px}
}
.ws-empty{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:16px 20px;border:1px dashed var(--line-strong);border-radius:var(--r-lg);color:var(--muted)}
/* ---------- what the agent approved ---------- */
.ws-seg .ws-count{margin-left:6px;height:16px;min-width:16px;padding:0 4px}
.ws-apprs{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px}
.ws-appr{display:flex;align-items:center;gap:12px;min-width:0;padding:8px 10px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface-2)}
.ws-appr.is-stand-in{border-style:dashed;border-color:var(--edt)}
.ws-appr-pic{flex:none;display:block;border-radius:6px;overflow:hidden}
.ws-appr-text{display:flex;flex-direction:column;gap:3px;flex:1;min-width:0;font-size:var(--fs-small)}
.ws-appr-text>a{overflow:hidden;font-size:14px;font-weight:600;color:var(--text);text-decoration:none;text-overflow:ellipsis;white-space:nowrap}
.ws-appr-text>a:hover{color:var(--accent-text)}
.ws-appr-state{display:inline-flex;align-items:center;gap:6px;color:var(--muted);font-weight:600}
.ws-appr-state .ws-mark{width:16px;height:16px}
.ws-who.is-stand-in,.ws-appr-stand{color:var(--edt)}
.ws-appr-stand{font-size:var(--fs-micro);font-weight:700;white-space:nowrap}
.ws-btn-aside{flex:none;gap:6px}
.ws-btn-aside .ws-mark{width:14px;height:14px}
.ws-files{display:flex;flex-wrap:wrap;gap:16px}
.ws-file{display:flex;flex-direction:column;gap:6px;padding:12px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1)}
.ws-file code{font-family:var(--font-code);font-size:var(--fs-small);color:var(--code)}
/* ---------- the dock ---------- */
.ws-dock{--dock-h:min(47vh,440px);--run-h:min(47vh,360px);position:fixed;left:0;right:0;bottom:0;z-index:30;display:flex;flex-direction:column;max-height:var(--dock-h);border-top:1px solid var(--line-strong);background:var(--glass);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);box-shadow:var(--shadow-lg)}
.ws-dock:focus,.ws-dock:focus-visible{outline:none}
.ws-dock::before{content:"";position:absolute;left:0;right:0;top:-2px;height:2px;background:var(--strip)}
.ws-dock-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 20px;border-bottom:1px solid var(--line-soft)}
.ws-dock-head h2{min-width:0;margin:0;font-size:15px}
.ws-dock-body{display:grid;gap:10px 26px;padding:12px 20px 18px;overflow:auto}
.ws-kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:5px 14px;align-items:baseline;margin:0;font-size:var(--fs-small)}
.ws-kv dt{color:var(--muted);white-space:nowrap}
.ws-kv dd{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;min-width:0;margin:0;overflow-wrap:anywhere}
.ws-notice{padding:8px 12px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface-1);font-size:var(--fs-small)}
.ws-notice.t-rej{border-color:var(--rej-line);background:linear-gradient(var(--rej-soft),var(--rej-soft)),var(--surface-1)}
.ws-notice.t-info{border-color:var(--info-line);background:linear-gradient(var(--info-soft),var(--info-soft)),var(--surface-1)}
.ws-rails .ws-eyebrow{margin-top:2px}
.ws-rail{margin:6px 0 12px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface-1)}
.ws-opt{display:grid;grid-template-columns:minmax(0,1fr) minmax(110px,150px);align-items:center;gap:2px 10px;padding:5px 10px;font-size:var(--fs-small)}
.ws-opt+.ws-opt{border-top:1px solid var(--line-soft)}
.ws-optname{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 7px;min-width:0}
.ws-opt small{color:var(--accent-text);font-size:var(--fs-micro);white-space:nowrap}
.ws-opt.is-staged{background:linear-gradient(var(--info-soft),var(--info-soft))}
.ws-opt.is-staged small{color:var(--info)}
.ws-optctl{display:flex;align-items:center;gap:4px;min-width:0}
.ws-optctl>:first-child{flex:1 1 auto;min-width:0}
.ws-optname>span:first-of-type{font-weight:500}
.ws-opt.is-input .ws-pen{display:inline-flex;color:var(--muted);margin-right:-3px}
.ws-opt small.ws-pre{color:var(--muted)}
.ws-opt select.is-default,.ws-oseg.is-default button[aria-pressed="true"]{color:var(--muted)}
.ws-oseg{display:flex;width:100%}
.ws-oseg button{flex:1 1 0;min-width:0;padding:6px 6px;height:28px}
.ws-oseg button.is-dflt::after{content:"";display:inline-block;width:4px;height:4px;margin-left:4px;border-radius:50%;background:currentColor;opacity:.5;vertical-align:2px}
.ws-ofield{position:relative;display:flex;min-width:0}
.ws-ofield .ws-unit{position:absolute;right:7px;top:50%;transform:translateY(-50%);color:var(--muted);font-size:var(--fs-micro);pointer-events:none}
.ws-ofield input{padding-right:26px}
.ws-ofield.is-bad input{border-color:var(--rej-edge);box-shadow:0 0 0 2px var(--rej-soft,transparent);color:var(--rej)}
.ws-ofield input[type=number]{-moz-appearance:textfield}
.ws-ofield input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.ws-reset{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border:0;border-radius:var(--r-sm);background:transparent;color:var(--info);cursor:pointer}
.ws-reset:hover{background:var(--surface-3)}
.ws-more{display:inline-flex;align-items:center;gap:5px;margin:-4px 0 10px;padding:4px 8px;border:0;border-radius:var(--r-sm);background:transparent;color:var(--muted);font:600 var(--fs-small)/1.2 var(--font-ui);cursor:pointer}
.ws-more:hover,.ws-more[aria-expanded="true"]{color:var(--text)}
.ws-rail.is-more{margin-top:0}
.ws-mrows{display:grid;grid-template-columns:auto auto minmax(0,1fr);gap:4px 8px;align-items:center;margin:6px 0;padding:0;list-style:none;font-size:var(--fs-small)}
.ws-mrows li{display:contents}
.ws-mrows .ws-check{width:16px;height:16px}
.ws-mrows .ws-check.is-info{border-color:transparent;background:transparent}
.ws-mrows li.is-no>*{background:var(--rej-soft,transparent)}
.ws-mrows li>*{padding:3px 4px;border-radius:var(--r-sm)}
.ws-mrows li.is-no .ws-mname,.ws-mrows li.is-no .ws-mval{color:var(--rej);font-weight:600}
.ws-mrows .ws-mname{color:var(--muted)}
.ws-mrows .ws-mval small{color:var(--muted);font-weight:400}
.ws-fix{display:flex;flex-wrap:wrap;align-items:center;gap:5px 6px;margin:8px 0}
.ws-fix>.ws-ref{display:inline-flex;align-items:center;gap:5px;font-weight:600}
.ws-chdot{display:inline-block;flex:none;width:6px;height:6px;margin-right:5px;border-radius:50%;background:var(--info);vertical-align:1px}
.ws-facts .ws-line{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
.ws-facts dd>.ws-ref.ws-line{min-width:0}
.ws-facts small.ws-was,.ws-opt small.ws-was{color:var(--muted)}
.ws-dtab td.is-dflt{color:var(--muted);font-weight:400}
.ws-dtab th>*{margin-left:5px;vertical-align:-2px}
.ws-dtab .ws-dname b{display:block;font-weight:600}
.ws-dtab .ws-dname small{color:var(--muted);font-size:var(--fs-micro)}
.ws-same{margin-top:10px}
.ws-same summary{cursor:pointer;padding:4px 0}
.ws-same .ws-kv{margin-top:6px}
.ws-opt input,.ws-opt select,.ws-field input,.ws-field select,.ws-field textarea{width:100%;min-width:0;height:28px;padding:0 6px;border:1px solid var(--line-strong);border-radius:var(--r-sm);background:var(--surface-2);color:var(--text);font:inherit;font-size:var(--fs-small)}
.ws-field textarea{height:auto;min-height:56px;padding:6px;resize:vertical}
.ws-asks{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
/* the step's details, with what can be asked of it right under them: the details scroll, the requests stay in view */
.ws-dside>.ws-dmain{display:flex;flex-direction:column;gap:10px;overflow:hidden}
/* the details keep their height up to two thirds of the column (Look closer never cut off under a picture); the requests give way */
.ws-dmain>.ws-dstep{flex:0 0 auto;max-height:66%;min-height:0;overflow-y:auto;overscroll-behavior:contain}
.ws-dasks{flex:0 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding-top:10px;border-top:1px solid var(--line-soft)}
.ws-dasks .ws-reqs{margin-top:8px}
.ws-ask-one{display:inline-flex;align-items:center;gap:6px}
/* what a request keeps and makes again: kept stages dimmed with a tick, the stages made again ringed in the ask colour */
.ws-plan{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:0;padding:0;list-style:none}
.ws-plan li{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 9px;border:1px solid var(--line);border-radius:var(--r-pill);font-size:var(--fs-small);white-space:nowrap}
.ws-plan li.is-kept{color:var(--faint);background:none}
.ws-plan li.is-again{border:1.5px solid var(--info);color:var(--text);font-weight:600;background:linear-gradient(var(--info-soft),var(--info-soft)),var(--surface-1)}
.ws-plan .ws-paid{width:14px;height:14px}
.ws-sheet-cost{margin:0}
.ws-uses{color:var(--faint);font-size:var(--fs-small);white-space:nowrap}.ws-uses.is-paid{color:var(--edt)}
/* a request as the Play window's note card (note-kit's .ncard, .st, .thread): what was asked, its pill, when, what the
   owner wrote and changed, then the agent's replies in plain words */
.ws-reqs{display:grid;gap:8px;margin:10px 0 0}
.ws-rcard{gap:6px;padding:8px 10px;font-size:var(--fs-small)}
.ws-rcard .ncard-top{align-items:center}
.ws-rcard .ncard-name{margin-top:0}
.ws-rcard .ncard-meta{flex-wrap:wrap;gap:4px 8px;margin-top:-2px}
.ws-rcard .ncard-meta .btn{min-height:24px;padding:0 8px;font-size:var(--fs-micro)}
.ws-rcard .ws-chips{display:flex;flex-wrap:wrap;gap:4px}
.ws-rplan li{height:20px;padding:0 7px;font-size:var(--fs-micro)}
.ws-rplan .ws-paid{width:12px;height:12px}
.ws-rtext{margin:0;font-size:var(--fs-small)}
.ws-rcard .reply{padding:6px 8px;font-size:var(--fs-small)}
.ws-rsay{color:var(--text);line-height:1.4}
.ws-inchat{display:inline-flex;align-items:center;gap:5px;margin:2px 0 0;color:var(--tgt);font-size:var(--fs-small);font-weight:600;white-space:normal}
.ws-dock.k-compare .ws-dock-body{grid-template-columns:minmax(0,1fr)}
/* a request opened, and the brief: the run dock's own height whatever they hold (a long thread scrolls inside) */
.ws-dock.k-request{--dock-h:var(--run-h)}
.ws-dock.k-brief{--dock-h:var(--run-h);height:var(--run-h)}
.ws-dock.k-request .ws-dock-body,.ws-dock.k-brief .ws-dock-body{flex:1;min-height:0;overscroll-behavior:contain}
.ws-dock.k-request .ws-dock-body{grid-template-columns:minmax(0,1fr);align-content:start}
.ws-dreq{max-width:72ch}
.ws-dock.k-brief .ws-dock-body{grid-template-columns:minmax(0,72ch) minmax(0,60ch);grid-template-rows:minmax(0,1fr);overflow:hidden}
.ws-dock.k-brief .ws-dock-body>*{min-height:0;overflow-y:auto;overscroll-behavior:contain}
.ws-bnow{display:grid;gap:8px;max-width:72ch}
.ws-btext{display:flex;align-items:flex-start;gap:7px;margin:0;font-size:var(--fs-read);line-height:1.45;overflow-wrap:anywhere}
.ws-btext .ic{flex:none;margin-top:3px;color:var(--faint)}
.ws-bta{width:100%;min-height:64px;padding:7px 9px;border:1px solid var(--line-strong);border-radius:var(--r-md);background:var(--surface-2);color:var(--text);font:inherit;font-size:var(--fs-small);line-height:1.45;resize:vertical}
.ws-bta:focus{border-color:var(--accent-line)}
.ws-bsend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}
.ws-bwhy{font-size:var(--fs-small)}.ws-bwhy[hidden]{display:none}
.ws-bfrom{display:inline-flex;align-items:center;gap:6px;color:var(--muted);font-size:var(--fs-small)}
.ws-bfrom select{height:26px;padding:0 6px;border:1px solid var(--line-strong);border-radius:var(--r-sm);background:var(--surface-2);color:var(--text);font:inherit}
.ws-dbrief .ws-reqs{max-width:72ch;margin-top:12px}
/* a request's pill in the small forms (the river's lane, the Library's card) */
.st.ws-st-sm{height:18px;gap:4px;padding:0 7px;font-size:var(--fs-micro)}
.num.ws-num-sm{min-width:18px;height:18px;padding:0 4px;font-size:var(--fs-micro)}
.ws-wsub .num,.ws-wsub .st{vertical-align:middle}
.ws-runname .num{margin-right:2px}
.ws-runname .num.is-you{box-shadow:inset 0 0 0 1px var(--edt-line);color:var(--edt)}
.ws-stand .ws-cap .st{margin-right:6px}
.ws-ctlrow{display:flex;align-items:center;gap:10px}
.ws-paid{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:16px;border-radius:50%;background:var(--edt);color:var(--edt-ink)}
.ws-uses .ws-paid{margin-right:5px;width:14px;height:14px}
.ws-uses.is-paid{display:inline-flex;align-items:center}
.ws-filetile{display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;flex:none;border:1px solid var(--line-strong);border-radius:var(--r-sm);background:var(--surface-2);color:var(--muted);font-size:var(--fs-micro);line-height:1;overflow:hidden}
.ws-cmprow{display:flex;flex-wrap:wrap;align-items:stretch;gap:12px;margin-bottom:14px}
.ws-cmpcard{padding:10px 12px 12px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1)}
.ws-cmpcard.is-cur{border-color:var(--acc-line)}
.ws-cmpwho{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:0 0 8px;font-size:var(--fs-small)}
.ws-dtabbox{max-width:100%;overflow-x:auto}
.ws-dtab th.is-cur{color:var(--acc)}
.ws-dtab th{white-space:nowrap}
.ws-cmpcard .is-diff{color:var(--accent-text)}
.ws-dtab{width:100%;max-width:980px;margin-top:6px;border-collapse:collapse;font-size:var(--fs-small)}
.ws-dtab th,.ws-dtab td{padding:6px 10px;border-top:1px solid var(--line-soft);text-align:left;vertical-align:top}
.ws-dtab th{color:var(--muted);font-weight:600}
.ws-dtab td.is-diff{color:var(--accent-text);font-weight:600}
.ws-briefs{display:grid;gap:10px;margin:0 0 12px;padding:0;list-style:none;max-width:72ch}
.ws-briefs li{padding:8px 12px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface-1)}
.ws-briefs li.is-cur{border-color:var(--stream-a)}
.ws-briefs p{margin:0}
.ws-briefruns{display:flex;flex-wrap:wrap;gap:4px 10px;margin-top:6px!important;font-size:var(--fs-small)}
.ws-path{font-family:var(--font-code);font-size:var(--fs-small);color:var(--code);overflow-wrap:anywhere}
/* the tip: every long form, by hover, focus, a tap of a mark or a long press */
.ws-tip{position:fixed;z-index:1000;width:max-content;max-width:240px;padding:6px 9px;border:1px solid var(--line-strong);border-radius:var(--r-md);background:var(--surface-3);color:var(--text);font:400 var(--fs-small)/1.4 var(--font-ui);box-shadow:var(--shadow-md);pointer-events:none;overflow-wrap:anywhere}
.ws-tip[hidden]{display:none}
.ws-tip.is-itemized{padding:10px 12px;color:var(--muted);font-variant-numeric:tabular-nums}
.ws-tip.is-itemized>div:first-child{font-weight:600;color:var(--text);margin-bottom:5px}
.ws-tip-step{display:flex;align-items:baseline;justify-content:space-between;gap:16px;padding-block:2px}
.ws-tip-step b{font-weight:600;color:var(--text);text-align:right}
.ws-tip-step+div:not(.ws-tip-step){border-top:1px solid var(--line-strong);padding-top:6px;margin-top:5px}
.ws-tip.is-cost{pointer-events:auto;max-height:min(360px,calc(100dvh - 16px));overflow:auto;overscroll-behavior:contain}
:is(#bc-estimate,#bc-earlier)[data-tip],.ws-kv [data-fk=price][data-tip]{border-radius:var(--r-sm);cursor:help}
:is(#bc-estimate,#bc-earlier,.ws-kv [data-fk=price])[data-tip]:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
:is(#bc-estimate,#bc-earlier,.ws-kv [data-fk=price])[data-tip]:hover b{text-decoration:underline dotted;text-underline-offset:3px}
.ws-kv [data-fk=price] .ws-paid{margin-right:6px;vertical-align:middle}
/* the request sheet */
.ws-sheet{width:min(520px,calc(100vw - 32px));padding:0;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1);color:var(--text);box-shadow:var(--shadow-lg)}
.ws-sheet::backdrop{background:var(--overlay)}
.ws-sheet form{display:grid;gap:12px;padding:16px 18px 18px}
.ws-sheet h2{display:flex;align-items:center;gap:8px;margin:0;font-size:var(--fs-read)}
.ws-field{display:grid;gap:4px;font-size:var(--fs-small)}
.ws-field>span{color:var(--muted)}
.ws-field small{color:var(--faint)}
.ws-sheet-note{margin:0;font-size:var(--fs-small)}
.ws-sheet-err{margin:0;color:var(--rej);font-size:var(--fs-small)}
.ws-sheet-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px}
/* the request sheet's fields: a new run's groups (a one-word heading beside its rows), Way, Kept, More, the cost line; the body scrolls, Send stays in view */
.ws-rsheet{width:min(600px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:hidden}
.ws-rsheet form{display:flex;flex-direction:column;gap:0;max-height:calc(100dvh - 26px);padding:0}
.ws-rsheet h2{flex:none;flex-wrap:wrap;padding:16px 18px 10px}
.ws-fromchip{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border:1px solid var(--line);border-radius:var(--r-sm);color:var(--muted);font:500 var(--fs-micro)/1 var(--font-ui)}
.ws-sbody{flex:1 1 auto;min-height:0;display:grid;gap:12px;padding:2px 18px 14px;overflow:auto;overscroll-behavior:contain}
.ws-sbody.is-groups{gap:0;padding-top:0}
.ws-sfoot{flex:none;display:grid;gap:10px;padding:12px 18px 16px;border-top:1px solid var(--line-soft);background:var(--surface-1)}
.ws-sgrid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.ws-sgrid:empty{display:none}
.ws-sgroup{display:grid;grid-template-columns:72px minmax(0,1fr);gap:8px 12px;padding:12px 0;border-top:1px solid var(--line-soft)}
.ws-sbody>.ws-sgroup:first-of-type{border-top:0}
.ws-sgroup[hidden]{display:none}
.ws-sghead{margin:0;padding-top:8px;color:var(--muted);font:700 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.06em;text-transform:uppercase}
.ws-sgrows{display:grid;gap:10px;min-width:0}
.ws-sfield{grid-column:1/-1;display:grid;gap:5px;min-width:0;font-size:var(--fs-small)}
.ws-sgrows>.ws-sfield{grid-template-columns:64px minmax(0,1fr);align-items:start;column-gap:10px}
.ws-sgrows>.ws-sfield[data-field="preset"]{grid-template-columns:minmax(0,1fr)}
.ws-sgrows>.ws-sfield>.ws-ferr{grid-column:2}
.ws-sgrows>.ws-sfield[data-field="preset"]>.ws-ferr{grid-column:1}
.ws-slabel{display:flex;align-items:baseline;gap:4px;min-width:0;color:var(--muted)}
.ws-sgrows>.ws-sfield>.ws-slabel{flex-direction:column;align-items:flex-start;gap:1px;padding-top:7px;overflow-wrap:anywhere}
.ws-sgrows>.ws-sfield.is-chat>.ws-slabel{padding-top:6px}
.ws-slabel small{margin-left:4px;color:var(--faint);font-size:var(--fs-micro)}
.ws-sgrows .ws-slabel small{margin:0}
.ws-sfield input:not([type="radio"]):not([type="checkbox"]),.ws-sfield textarea{width:100%;min-width:0;height:32px;padding:0 8px;border:1px solid var(--line-strong);border-radius:var(--r-sm);background:var(--surface-2);color:var(--text);font:inherit;font-size:var(--fs-small)}
.ws-sfield textarea{height:auto;min-height:72px;padding:7px 8px;line-height:1.4;resize:vertical}
.ws-sgrows textarea{min-height:52px}
.ws-sfield input::placeholder,.ws-sfield textarea::placeholder{color:var(--faint)}
.ws-sfield.is-bad input:not([type="radio"]):not([type="checkbox"]),.ws-sfield.is-bad textarea,.ws-sfield.is-bad .ws-pick{border-color:var(--rej-edge);outline:1px solid var(--rej-edge)}
.ws-sfield.is-bad .ws-pick{border-radius:var(--r-sm);outline-offset:3px}
.ws-ferr{margin:0;color:var(--rej);font-size:var(--fs-small)}
.ws-ferr[hidden]{display:none}
/* a number or a size: its unit inside the field at its right edge, its quick picks beside it */
.ws-sctl{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
.ws-ubox{position:relative;display:inline-flex;flex:0 1 128px;min-width:96px}
.ws-rsheet .ws-sfield .ws-ubox input{padding-right:30px}
.ws-sctl>input{flex:0 1 128px;min-width:96px}
.ws-unit{position:absolute;top:50%;right:8px;transform:translateY(-50%);color:var(--faint);font-size:var(--fs-micro);pointer-events:none}
.ws-qpicks{display:flex;flex-wrap:wrap;gap:4px;min-width:0}
.ws-qpick{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:32px;height:32px;padding:0 8px;border:1px solid var(--line-strong);border-radius:var(--r-sm);background:var(--surface-2);color:var(--text);font:600 var(--fs-small)/1 var(--font-ui);cursor:pointer}
.ws-qpick span{font-weight:400;color:var(--muted)}
.ws-qpick:hover{border-color:var(--accent-line)}
.ws-qpick[aria-pressed="true"]{border-color:var(--accent-line);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-2)}
.ws-qpick:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.ws-pick{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.ws-pchip{position:relative;display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 11px;border:1px solid var(--line-strong);border-radius:var(--r-pill);background:var(--surface-2);color:var(--muted);font-weight:600;cursor:pointer;user-select:none}
.ws-rsheet .ws-pchip{height:30px;padding:0 11px;border-color:var(--line-strong);border-radius:var(--r-pill);background:var(--surface-2);color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui)}
.ws-pchip input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.ws-pchip .ws-tick{display:none}
.ws-pchip:hover,.ws-rsheet .ws-pchip:hover{border-color:var(--accent-line);color:var(--text)}
.ws-pchip:has(input:checked){border-color:var(--accent-line);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-2);color:var(--text)}
.ws-pchip:has(input:checked) .ws-tick{display:inline-flex}
.ws-pchip:has(input:focus-visible){outline:2px solid var(--focus);outline-offset:2px}
.ws-pchip.is-none{font-weight:400;color:var(--faint)}
.ws-pchip .ws-paid{width:14px;height:14px}
.ws-pcount{color:var(--faint);font-size:var(--fs-micro);white-space:nowrap}
/* a way's ready dot: filled when every service it uses is ready, a ring when one is missing or none was checked */
.ws-rdot{flex:none;width:7px;height:7px;border-radius:50%;border:1.5px solid var(--faint)}
.ws-rdot.r-ready{border-color:var(--acc);background:var(--acc)}
.ws-rdot.r-missing{border-color:var(--edt)}
.ws-way.is-paid{border-style:dashed}
/* Kept: the options the source run set, each with its drop cross */
.ws-kept{display:flex;flex-wrap:wrap;gap:6px;min-width:0;padding-top:4px}
.ws-rsheet .ws-kchip{height:26px;padding:0 2px 0 8px;font-size:var(--fs-small)}
.ws-kdrop{display:inline-grid;place-items:center;width:26px;height:26px;padding:0;border:0;border-radius:var(--r-sm);background:none;color:var(--muted);cursor:pointer}
.ws-kdrop:hover{background:var(--surface-3);color:var(--text)}
.ws-kdrop:focus-visible{outline:2px solid var(--focus);outline-offset:1px}
.ws-srow{position:relative;display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px 14px}
.ws-sfold{flex:1 1 100%;min-width:0}
.ws-sbody.is-groups>.ws-sfold{padding:10px 0 4px;border-top:1px solid var(--line-soft)}
.ws-sfold>summary{display:flex;align-items:center;gap:6px;min-width:0;min-height:28px;color:var(--muted);font-size:var(--fs-small);cursor:pointer;list-style:none}
.ws-sfold>summary b{color:var(--text)}
.ws-sfold>summary .ws-muted{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ws-mcount{display:inline-grid;place-items:center;min-width:16px;height:16px;padding:0 4px;border-radius:var(--r-pill);background:var(--surface-3);color:var(--muted);font:700 var(--fs-micro)/1 var(--font-ui)}
.ws-sfold>summary::-webkit-details-marker{display:none}
.ws-sfold>summary:hover{color:var(--text)}
.ws-sfold>summary svg{flex:none;transition:transform .15s}
.ws-sfold[open]>summary svg{transform:rotate(90deg)}
.ws-sfold>.ws-sgrid{margin-top:8px}
.ws-sfold>.ws-sgrows{margin:8px 0 6px 84px}
.ws-chatline{display:inline-flex;align-items:center;gap:6px;min-height:28px;margin:0;color:var(--muted);font-size:var(--fs-small)}
.ws-muted{color:var(--faint)}
.ws-thisrun{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:8px 12px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface-2);font-size:var(--fs-small)}
.ws-tcost{display:inline-flex;align-items:center;gap:5px;color:var(--acc);font-weight:600}
.ws-tcost.is-paid{color:var(--edt)}
.ws-tcost .ws-paid{width:14px;height:14px}
.ws-tuses{display:inline-flex;flex-wrap:wrap;gap:4px}
.ws-tuse{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 8px;border:1px solid var(--line);border-radius:var(--r-pill);background:var(--surface-1);color:var(--text);font:600 var(--fs-micro)/1 var(--font-ui)}
.ws-goes{display:inline-flex;align-items:center;gap:4px;min-width:0;color:var(--muted);white-space:nowrap}
.ws-goes.is-replace{color:var(--text)}
.ws-goes svg{flex:none;color:var(--muted)}
.ws-tasks{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px 6px;color:var(--text)}
.ws-task{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.ws-task svg{color:var(--muted)}
.ws-sep{color:var(--faint)}
.ws-listen{display:inline-flex;align-items:center;gap:6px;color:var(--muted);font-size:var(--fs-small)}
.ws-ldot{width:7px;height:7px;border-radius:50%;background:var(--faint)}
.ws-listen.is-on{color:var(--info)}
.ws-listen.is-on .ws-ldot{background:var(--info);box-shadow:0 0 0 3px var(--info-soft)}
/* a toast stays in view on a page scrolled down */
.ws>.toasts{position:fixed;top:auto;bottom:var(--sp-4)}
/* a phone: the sheet rises from the bottom, each group's heading above its rows, 16 px fields and 44 px targets */
@media (max-width:479px){
.ws-rsheet{width:100vw;max-width:100vw;max-height:calc(100dvh - 12px);margin:auto 0 0;border-width:1px 0 0;border-radius:var(--r-lg) var(--r-lg) 0 0}
.ws-rsheet form{max-height:calc(100dvh - 13px)}
.ws-rsheet h2{padding:14px 14px 8px}
.ws-sbody{padding:2px 14px 12px}
.ws-sfoot{padding:10px 14px 12px}
.ws-sgroup{grid-template-columns:minmax(0,1fr);gap:8px}
.ws-sghead{padding-top:0}
.ws-sfold>.ws-sgrows{margin-left:0}
.ws-sfield input:not([type="radio"]):not([type="checkbox"]),.ws-sfield textarea,.ws-rsheet .btn{min-height:44px;font-size:16px}
.ws-sfield input:not([type="radio"]):not([type="checkbox"]){height:44px}
.ws-pchip,.ws-rsheet .ws-pchip{height:44px;padding:0 14px}
.ws-qpick{min-width:44px;height:44px}
.ws-rsheet .ws-kchip{height:44px;padding-left:12px}
.ws-kdrop{width:40px;height:40px}
.ws-sfold>summary,.ws-chatline{min-height:44px}
.ws-srow>.ws-chatline{position:static;max-width:none}
.ws-thisrun{padding:8px 10px}
}
/* who approves the art: the rule in the top bar, its request, Change; the sheet's four answers */
.ws-rule{margin-left:auto;display:inline-flex;align-items:center;gap:8px;min-width:0}
.ws-rule[hidden]{display:none}
/* the bar's fit: nothing is cut mid-word. The game's title gives way first, cut with an ellipsis; the rule's words last
   (an ellipsis, the whole in the tip). The nav, the request and Change never shrink. */
.ws-bar-in>.ws-home{flex-shrink:100}
.ws-bar-in>.ws-nav{flex:none}
.ws-rule-now,.ws-rule-req,.ws-rule-state{display:inline-flex;align-items:center;gap:6px;min-width:0;color:var(--bar-strong);font-size:var(--fs-small);font-weight:600;white-space:nowrap}
.ws-rule-now{flex:0 1 auto}
.ws-rule-now .ws-rule-words{min-width:4ch;max-width:36ch}
.ws-rule-req,.ws-rule-state{flex:none}
.ws-rule-words{overflow:hidden;text-overflow:ellipsis}
.ws-rule-state{color:var(--edt);font-weight:400}
.ws-rule .ws-mark.m-agent-ok,.ws-rule .ws-mark.m-stuck{background:transparent}
.ws-rule-req{height:24px;padding:0 8px;border:1px solid var(--bar-line);border-radius:var(--r-pill);background:transparent;color:var(--bar-text);font-family:inherit;cursor:pointer}
.ws-rule-req:hover{color:var(--bar-strong);background:var(--bar-fill)}
.ws-rule-req.t-warn{border-color:var(--edt);color:var(--edt)}.ws-rule-req.t-rej{border-color:var(--rej-edge)}
.ws-rule .ws-btn-ask{flex:none;background:var(--bar-fill);border-color:var(--bar-live);color:var(--bar-live)}
/* the sheet: each answer with who approves the first result and the next ones, and its line */
.ws-rule-sheet{width:min(560px,calc(100vw - 32px));max-height:calc(100dvh - 32px)}
.ws-rule-choices{display:grid;gap:4px}
.ws-rule-head{display:flex;justify-content:flex-end;gap:0;padding-right:8px;color:var(--faint);font-size:var(--fs-micro)}
.ws-rule-head span:first-child{width:22px;text-align:center}
.ws-rule-head span:last-child{width:69px;text-align:center}
.ws-rule-choice{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:start;gap:4px 10px;padding:8px;border:1px solid transparent;border-radius:var(--r-md);cursor:pointer}
.ws-rule-choice:hover{background:var(--surface-2)}
.ws-rule-choice:has(input:checked){border-color:var(--line-strong);background:var(--surface-2)}
.ws-rule-choice input{margin:3px 0 0}
.ws-rule-pick{display:grid;gap:2px;min-width:0}
.ws-rule-name{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}
.ws-rule-line{font:400 var(--fs-small)/1.35 var(--font-ui);color:var(--muted)}
.ws-rule-tag{display:inline-flex;align-items:center;height:18px;padding:0 7px;border:1px solid var(--acc-line);border-radius:var(--r-pill);color:var(--acc);font-size:var(--fs-micro);font-weight:600}
.ws-rule-tag.is-unagreed{border-color:var(--edt-line);color:var(--edt)}
.ws-rule-marks{display:inline-flex;align-items:center;gap:3px;margin-top:1px}
.ws-rule-marks .ws-mark{width:18px;height:18px}
.ws-rule-then{width:1px;height:14px;margin:0 3px;background:var(--line-strong)}
.ws-mark.m-own{border:1.5px solid var(--line-strong);color:var(--muted)}
.ws-rule-aspects{overflow-wrap:anywhere;margin:0 0 0 8px;color:var(--muted);font-size:var(--fs-small)}
.ws-rule-why{color:var(--faint);font-size:var(--fs-small)}
.ws-rule-why:empty{display:none}
.ws-rule-asks{display:grid;gap:8px;padding-top:12px;border-top:1px solid var(--line)}
.ws-rule-asks[hidden]{display:none}
.ws-rule-asks-h{margin:0;font-size:var(--fs-small)}
.ws-rule-earlier{display:grid;gap:8px}
.ws-rule-earlier>summary{line-height:24px;cursor:pointer;color:var(--muted);font-size:var(--fs-small)}
.ws-rule-earlier[open]{gap:8px}
@media (max-width:760px){
.ws-rule .ws-rule-words{display:none}
}
@media (max-width:1179px){
.ws-page{padding:16px 16px 32px}
}
@media (max-width:760px){
.ws-bar-in{gap:8px;padding:0 12px}
.ws-game{display:none}
.ws-head,.ws-ahead{flex-wrap:wrap}
.ws-aside{align-items:flex-start}
/* the dock is a sheet over the whole screen (the top bar too), Close at its top */
.ws-dock{--dock-h:100dvh;--run-h:100dvh;top:0;z-index:50;max-height:none;height:100dvh}
.ws-amain{flex-basis:100%}
.ws-aside{flex:1 1 100%;min-width:0;flex-direction:row;flex-wrap:wrap;align-items:flex-end}
.ws-aside>*{max-width:100%}
.ws-dock-head{position:sticky;top:0;padding:8px 12px}
.ws-dock-body{padding:10px 12px 18px}
/* the options at phone width: 16 px fields (no zoom on focus), 44 px targets */
.ws-opt{grid-template-columns:minmax(0,1fr) minmax(130px,170px)}
.ws-opt input,.ws-opt select,.ws-oseg button{height:44px;font-size:16px}
.ws-reset{width:44px;height:44px}
.ws-more{min-height:44px}
}
/* ---------- the runs list (and the Library's switch to it) ---------- */
.ws-lswitch{display:inline-flex;flex:none;margin-right:auto;border:1px solid var(--line-strong);border-radius:var(--r-md);overflow:hidden}
.ws-lswitch a{display:inline-flex;align-items:center;height:30px;padding:0 12px;background:var(--surface-1);color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui);text-decoration:none}
.ws-lswitch a+a{border-left:1px solid var(--line)}
.ws-lswitch a:hover{color:var(--text)}
.ws-lswitch a.is-on{background:var(--surface-3);color:var(--text)}
.ws-head h1+.ws-lswitch{margin-left:-8px}
.ws-lfilter{height:24px;padding:0 8px;margin-right:auto;font-size:var(--fs-small)}
.ws-head .ws-lswitch:has(+.ws-lfilter){margin-right:0}
.ws-runshead{flex-wrap:wrap;row-gap:12px}
.ws-rtools{display:flex;align-items:center;gap:10px;min-width:0;max-width:100%}
.ws-rsegs{max-width:100%;overflow-x:auto;scrollbar-width:none}
.ws-rsegs button{display:inline-flex;align-items:center;flex:none;white-space:nowrap}
.ws-rpick{height:32px;max-width:220px;padding:0 8px;border:1px solid var(--line-strong);border-radius:var(--r-md);background:var(--surface-1);color:var(--text);font:600 var(--fs-small)/1 var(--font-ui)}
.ws-rday{margin-top:6px}
.ws-rday+.ws-rday{margin-top:18px}
.ws-rday>.ws-eyebrow{margin:0 0 8px}
.ws-rrows{border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);overflow:hidden}
.ws-rrow{display:grid;grid-template-columns:40px minmax(140px,1.2fr) minmax(130px,1fr) minmax(90px,130px) minmax(160px,1.3fr) minmax(80px,120px) 84px 12px;grid-template-areas:"pic name recipe dots state cost when go";align-items:center;gap:6px 16px;min-height:56px;padding:7px 14px;color:var(--text);text-decoration:none;box-shadow:inset 3px 0 var(--r-ink,transparent)}
:is(.ws-rrows,.ws-rkids)>*+*{border-top:1px solid var(--line-soft)}
.ws-rrow:hover{background:var(--hover)}
.ws-rrow:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.ws-rrow.t-warn{--r-ink:var(--edt)}.ws-rrow.t-info{--r-ink:var(--info)}
.ws-rpic{grid-area:pic;display:flex}
.ws-rico{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:var(--r-sm);background:var(--surface-2);color:var(--muted)}
.ws-rico.t-warn{color:var(--edt)}.ws-rico.t-info{color:var(--info)}
.ws-rname{grid-area:name;display:flex;flex-direction:column;gap:2px;min-width:0}
.ws-rname b.ws-brand{font-size:var(--fs-ui);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ws-rsub{display:inline-flex;align-items:center;gap:5px;min-width:0;color:var(--muted);font-size:var(--fs-small);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ws-rrecipe{grid-area:recipe;display:flex;align-items:center;gap:6px;min-width:0;font-size:var(--fs-small);font-weight:600}
.ws-rrtitle{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.ws-rrecipe .ws-chip{flex:none;max-width:110px}
.ws-rdots{grid-area:dots;display:flex;align-items:center;min-width:0;overflow:hidden}
.ws-rdots i{position:relative;flex:none;width:9px;height:9px;border:1.5px solid var(--line-field);border-radius:50%}
.ws-rdots i+i{margin-left:9px}
.ws-rdots i+i::before{content:"";position:absolute;right:calc(100% + 1.5px);top:50%;width:9px;height:1.5px;margin-top:-.75px;background:var(--line-field)}
.ws-rdots i.d-done{border-color:var(--accent);background:var(--accent)}
.ws-rdots i.d-you{border-color:var(--edt);background:var(--edt)}
.ws-rdots i.d-bad{border-color:var(--rej-edge);background:var(--rej-edge)}
.ws-rdots i.d-run{border-color:var(--info);box-shadow:0 0 0 2px var(--info-soft)}
.ws-rdots i.d-agent{border-style:dashed;border-color:var(--info)}
.ws-rdots i.d-skip{border-style:dashed;opacity:.5}
.ws-rstate{grid-area:state;display:flex;align-items:center;gap:7px;min-width:0;font-size:var(--fs-small);white-space:nowrap}
.ws-rstate .ws-mark{width:18px;height:18px}
.ws-rstate b{font-weight:700}
.ws-rstate.t-warn b{color:var(--edt)}.ws-rstate.t-info b{color:var(--info)}.ws-rstate.t-acc b{color:var(--acc)}.ws-rstate.t-rej b{color:var(--rej)}
.ws-rdetail{min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--muted);font-variant-numeric:tabular-nums}
.ws-rcost{grid-area:cost;display:flex;align-items:center;gap:5px;min-width:0;color:var(--muted);font-size:var(--fs-small);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ws-rcost.is-paid{color:var(--edt)}.ws-rcost .ws-paid{width:14px;height:14px}
.ws-rwhen{grid-area:when;color:var(--muted);font-size:var(--fs-small);white-space:nowrap;text-align:right}
.ws-rgo{grid-area:go;display:flex;color:var(--faint)}
.ws-rview button{flex:none;white-space:nowrap}
button.ws-rline{width:100%;border:0;background:none;font:inherit;text-align:left;cursor:pointer}
button.ws-rline:hover{background:var(--hover)}
.ws-rline .ws-rgo svg{transition:transform var(--t-fast) var(--ease)}
.ws-rgrp.is-open>.ws-rline{background:var(--surface-2)}
.ws-rgrp.is-open>.ws-rline .ws-rgo{color:var(--muted)}
.ws-rgrp.is-open>.ws-rline .ws-rico{background:var(--surface-1)}
.ws-rgrp.is-open>.ws-rline .ws-rgo svg{transform:rotate(180deg)}
.ws-rkids{border-top:1px solid var(--line-soft)}
.ws-rkids[hidden]{display:none}
.ws-rkids .ws-rpic{position:relative;left:28px}.ws-rkids .ws-rname{padding-left:28px}
.ws-rlead{display:flex;align-items:center;gap:6px;min-width:0;color:var(--muted)}.ws-rlead b{color:var(--text)}.ws-rlead .ws-chip{flex:none;max-width:110px}
.ws-rmore{display:block;width:100%;min-height:36px;padding:0 14px 0 98px;border:0;border-top:1px solid var(--line-soft);background:none;color:var(--muted);font:600 var(--fs-small)/1.2 var(--font-ui);text-align:left;cursor:pointer}
.ws-rmore:hover{background:var(--hover);color:var(--text)}
.ws-rmore:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
@media (max-width:1179px){
.ws-rrow{grid-template-columns:40px minmax(120px,1.2fr) minmax(110px,1fr) minmax(150px,1.3fr) minmax(70px,110px) 74px 12px;grid-template-areas:"pic name recipe state cost when go"}
.ws-rdots{display:none}
}
@media (max-width:760px){
.ws-runshead h1{flex:1 1 auto}
.ws-runshead .ws-lswitch{margin-right:0}
.ws-rtools{flex:1 1 100%;flex-wrap:wrap}
.ws-rsegs{display:flex;flex:1 1 100%}
.ws-rsegs button{flex:1 1 auto;justify-content:center;padding:7px 8px}
.ws-rsegs .ws-count{display:none}
.ws-rrow{grid-template-columns:40px minmax(0,1fr) 12px;grid-template-areas:"pic name go" "pic state go";gap:3px 12px;padding:9px 12px}
.ws-rpic{align-self:start;margin-top:2px}
.ws-rrecipe,.ws-rdots,.ws-rcost,.ws-rwhen{display:none}
.ws-rview{order:2}.ws-rpick{order:3}
.ws-rkids .ws-rrow{padding-left:26px}.ws-rkids .ws-rpic{left:0}.ws-rkids .ws-rname{padding-left:0}
.ws-rmore{padding-left:78px}
}
</style>`;
