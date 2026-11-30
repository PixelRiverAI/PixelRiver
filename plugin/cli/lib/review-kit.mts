// The review kit: what the app windows share, so they read and behave as one app: the Home page (./home-page.mts,
// with the reviews that open inside it: ./review-page.mts and its kinds) and the playtest window (./play-page.mts,
// with its live editor, ./play-editor.mts). The server half is plain functions (sizes, a JSON data block, the script that clears a sent page's
// saved work). The browser half is CSS (`KIT_CSS`: the app parts on top of the UI kit, ./ui-kit.mts, which holds the
// tokens, the base and the shared components: the shell, segmented controls, panes on a stage, the magnifier lens,
// toasts, the inspector's sections and fields, option cards, sheets) and a script (`KIT_SCRIPT`: the DOM helpers, icons,
// toasts, the lens, the tiling of pictures, waveforms, the compare frame, a hash router). A page composes them into its HTML: `KIT_CSS` before its own
// CSS, and its one nonce'd `<script>` as `(pageApp)(KIT_SCRIPT)`, so the page's app gets the kit as its argument (no
// other script runs and no file is served for it). Everything that differs between the pages stays in them.
import { closeSync, openSync, readSync } from 'node:fs';
import { escapeHtml } from './services/page-html.mts';
import { CHECKER, ICON } from './ui-kit.mts';
import { reviewKit } from './review-kit.page.mjs';
import type { KitIcons, ReviewKit } from './review-kit.page.mjs';

// ------------------------------------------------------------------------------------------------ server side

/** Width and height of a PNG from its header, or null (a page lays out its stage before the pictures arrive). */
export function pngSize(file: string) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const b = Buffer.alloc(24);
    if (readSync(fd, b, 0, 24, 0) < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.toString('latin1', 12, 16) !== 'IHDR') return null;
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // best effort
      }
    }
  }
}

const BACKSLASH = String.fromCharCode(92);
const SCRIPT_UNSAFE = new RegExp(`[<>&${String.fromCharCode(0x2028, 0x2029)}]`, 'g');
/** JSON that is safe inside a `<script type="application/json">` block (or as a literal in a nonce'd script); `null` for undefined. */
export const jsonForScript = (data: unknown) => (JSON.stringify(data) ?? 'null').replace(SCRIPT_UNSAFE, (c) => `${BACKSLASH}u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/**
 * The script a page sends once its form is sent: it removes the review's saved work (`key` and `key` + each of
 * `suffixes`) from localStorage. Empty without a nonce (no script may run then).
 */
export function forgetScript(key: string, suffixes: string[], nonce: string | null | undefined) {
  if (!nonce) return '';
  return `<script nonce="${escapeHtml(nonce)}">try{for(const s of ${jsonForScript(['', ...suffixes])})localStorage.removeItem(${jsonForScript(key)}+s)}catch{}</script>`;
}

// ---------------------------------------------------------------------------------------------- the design kit (CSS)

/** The colour tokens, dark and light (also for a page's own short pages, such as a reveal after a send). */
export { UI_TOKENS as KIT_TOKENS } from './ui-kit.mts';

/**
 * The app windows' styles, on top of the UI kit a page already carries in its head (tokens, base, buttons, pills):
 * the app reset, the shell (top bar, tools row, stage, side panel, action row), the stage with its panes and lens,
 * toasts, the filmstrip, the inspector and its fields, chips, callouts, option cards, sheets, the plain form's wrapper
 * and the narrow window. Each page's own `<style>` follows it (its layout grid and anything only it has), and may tune a
 * shared rule.
 */
export const KIT_CSS = `<style>
html,body{height:100%}
html:has(.plain.show){height:auto}
body.app-on{overflow:hidden}
:where(.app) button{margin:0;padding:0;border:0;border-radius:0;background:none;color:inherit;font:inherit;font-weight:inherit;text-align:inherit;cursor:pointer}
:where(.app) button:disabled{cursor:default}
:where(.app) label{display:inline;margin:0;font-weight:inherit}
:where(.app) h1,:where(.app) h2,:where(.app) h3,:where(.app) p{margin:0;font-size:inherit;font-weight:inherit}
:where(.app) ul,:where(.app) ol{margin:0;padding:0;list-style:none}
:where(.app) a{color:inherit;text-decoration:none}
.app:empty{display:none}
.app *{scrollbar-width:thin;scrollbar-color:var(--line-strong) transparent}
.grow{flex:1 1 auto}
@media (hover:none),(pointer:coarse){.kbd,.keyhint{display:none}}
.btn-primary.pulse{animation:pulse 1.1s ease-in-out 3}
@keyframes pulse{50%{box-shadow:0 0 0 6px var(--accent-soft),0 0 0 1px var(--accent-line)}}
.linkbtn{display:inline-flex;align-items:center;gap:6px;color:var(--muted);font-weight:600;font-size:var(--fs-ui);padding:4px 6px;border-radius:var(--r-sm)}
.linkbtn:hover{color:var(--text);background:var(--hover)}
.shell{display:grid;height:100dvh;min-height:0;grid-template-columns:var(--strip-w) minmax(0,1fr) var(--panel-w);grid-template-rows:var(--top-h) var(--tools-h) minmax(0,1fr) var(--act-h);grid-template-areas:"top top top" "strip tools panel" "strip stage panel" "strip act panel"}
.shell-top{grid-area:top;position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:var(--sp-3);min-width:0;padding:0 var(--sp-4);background:var(--bar-bg);color:var(--bar-text)}
.shell-top::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--strip)}
.shell-top>:last-child{justify-self:end}
.shell-id{display:flex;align-items:center;gap:10px;min-width:0}
.shell-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--bar-strong);font:700 var(--fs-read)/1.2 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
.shell-top .btn-ghost,.shell-top .btn-quiet{color:var(--bar-text)}
.shell-top .btn-ghost:hover,.shell-top .btn-quiet:hover{background:var(--bar-fill);border-color:var(--bar-line);color:var(--bar-strong)}
.shell-strip{grid-area:strip;min-width:0;min-height:0;overflow:auto;border-right:1px solid var(--line);background:var(--chrome)}
.shell-tools{grid-area:tools;display:flex;align-items:center;gap:var(--sp-2);min-width:0;padding:0 var(--sp-3);border-bottom:1px solid var(--line);background:var(--chrome)}
.shell-stage{grid-area:stage;position:relative;min-width:0;min-height:0;overflow:hidden;background:var(--stage)}
.shell-act{grid-area:act;display:flex;align-items:center;gap:var(--sp-2);min-width:0;padding:0 var(--sp-3);border-top:1px solid var(--line);background:var(--chrome)}
.shell-panel{grid-area:panel;display:flex;flex-direction:column;min-width:0;min-height:0;overflow:auto;border-left:1px solid var(--line);background:var(--chrome)}
.logo{width:32px;height:32px;border-radius:var(--r-md);display:grid;place-items:center;flex:none;color:var(--accent-ink);background:var(--accent);box-shadow:inset 0 0 0 1px var(--accent-edge)}
.top-actions{display:flex;align-items:center;gap:6px;flex:none}
.errbar{grid-area:err;display:flex;align-items:center;gap:10px;padding:9px 16px;background:linear-gradient(var(--rej-soft),var(--rej-soft)),var(--surface-1);color:var(--rej);border-bottom:1px solid var(--rej-line);font-weight:600}
.errbar .grow{color:var(--text);font-weight:400}
.num{display:inline-grid;place-items:center;flex:none;min-width:22px;height:22px;padding:0 5px;border-radius:var(--r-sm);background:var(--surface-1);box-shadow:inset 0 0 0 1px var(--line-strong);font:600 var(--fs-small)/1 var(--font-code);color:var(--text)}
.num.lg{min-width:30px;height:30px;font-size:var(--fs-ui);border-radius:var(--r-md)}
.tag{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border-radius:var(--r-sm);background:var(--tag);color:#fff;font-size:var(--fs-small);font-weight:600;white-space:nowrap;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.stage-wrap{grid-area:stage;position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--stage)}
.tools{flex:none;display:flex;align-items:center;gap:10px;height:var(--tools-h);padding:0 12px 0 18px;border-bottom:1px solid var(--line);background:var(--chrome);min-width:0}
.st-title{display:flex;align-items:baseline;gap:9px;min-width:0;max-width:34%;margin-right:6px}
.st-title h2{font-size:var(--fs-read);font-weight:600;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.st-sub{color:var(--muted);font-size:var(--fs-small);white-space:nowrap}
.seg{display:inline-flex;padding:2px;gap:2px;border-radius:var(--r-md);background:var(--well);box-shadow:inset 0 0 0 1px var(--line)}
.seg-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:var(--r-sm);color:var(--muted);font-weight:600;font-size:var(--fs-ui);white-space:nowrap;transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.seg-btn:hover{color:var(--text)}
.seg-btn[aria-pressed="true"]{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.tbtn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-width:30px;height:30px;padding:0 7px;border-radius:var(--r-md);color:var(--muted);font-weight:600;font-size:var(--fs-ui);font-variant-numeric:tabular-nums;white-space:nowrap;transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.tbtn:hover:not(:disabled){background:var(--hover);color:var(--text)}
.tbtn:disabled{opacity:.4}
.tbtn[aria-pressed="true"]{color:var(--accent-text);background:var(--accent-soft)}
.tsep{width:1px;height:20px;background:var(--line);margin:0 4px}
.stage{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;user-select:none;-webkit-user-select:none}
.stage-ui{position:absolute;inset:0;pointer-events:none;z-index:4}
.stage-ui>*{pointer-events:auto}
.pane{position:absolute;display:flex;flex-direction:column;z-index:1}
.pane.off{visibility:hidden}
.vp{position:relative;overflow:hidden;border-radius:var(--r-sm);background:var(--raised);box-shadow:0 0 0 1px var(--pane-line),0 2px 10px rgba(0,0,0,.18);cursor:pointer;touch-action:none;-webkit-touch-callout:none;transition:box-shadow var(--t-base) var(--ease)}
.pane.focus .vp{box-shadow:0 0 0 2px var(--accent-line),0 4px 18px rgba(0,0,0,.25)}
.vp-tags{position:absolute;inset:10px;display:flex;flex-wrap:wrap;align-content:flex-start;align-items:flex-start;gap:6px;pointer-events:none}
.vp-hint{position:absolute;right:10px;bottom:10px;display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 9px;border-radius:var(--r-pill);background:var(--tag);color:#fff;font-size:var(--fs-small);font-weight:600;pointer-events:none;opacity:0;transform:translateY(3px);transition:opacity var(--t-base) var(--ease),transform var(--t-base) var(--ease);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.vp:hover .vp-hint{opacity:1;transform:none;transition-delay:.35s}
@media (hover:none){.vp-hint{opacity:.9;transform:none}}
.bar{display:flex;align-items:center;gap:8px;height:46px;min-width:0}
.bar-label{display:inline-flex;align-items:center;gap:8px;min-width:0;height:30px;padding:0 6px 0 2px;border-radius:var(--r-sm);font-weight:600;white-space:nowrap}
button.bar-label:hover{background:var(--hover)}
.stage.loupe-on,.stage.loupe-on .vp{cursor:none}
.stage.loupe-on .vp-hint{opacity:0}
.loupe{position:absolute;z-index:7;border-radius:50%;overflow:hidden;pointer-events:none;background:var(--raised);box-shadow:0 0 0 3px rgba(255,255,255,.92),0 0 0 4px rgba(0,0,0,.35),0 16px 40px rgba(0,0,0,.45);animation:lpop var(--t-fast) var(--ease)}
.loupe.linked{box-shadow:0 0 0 2px rgba(255,255,255,.85),0 0 0 3px rgba(0,0,0,.3),0 8px 26px rgba(0,0,0,.4)}
.loupe.alone{${CHECKER(18)}}
.loupe-in{position:absolute;left:0;top:0}
.loupe-in img{display:block;width:100%;height:100%}
.loupe.px .loupe-in img{image-rendering:pixelated}
.loupe-ov{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.loupe::after{content:"";position:absolute;left:50%;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;background:linear-gradient(rgba(255,255,255,.85),rgba(255,255,255,.85)) center/1.5px 100% no-repeat,linear-gradient(rgba(255,255,255,.85),rgba(255,255,255,.85)) center/100% 1.5px no-repeat;filter:drop-shadow(0 0 1px rgba(0,0,0,.8));opacity:.75}
.loupe-tag{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);height:20px;padding:0 7px;border-radius:var(--r-pill);background:var(--tag);color:#fff;font:600 var(--fs-micro)/20px var(--font-ui);white-space:nowrap}
@keyframes lpop{from{opacity:0;transform:scale(.8)}}
.float{position:absolute;left:50%;top:12px;transform:translateX(-50%);display:flex;align-items:center;gap:3px;padding:4px;border-radius:var(--r-lg);background:var(--glass);border:1px solid var(--line);box-shadow:var(--pop);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);max-width:calc(100% - 24px);overflow-x:auto;z-index:4}
.tb{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 10px;border-radius:var(--r-md);color:var(--text);font-weight:600;font-size:var(--fs-ui);white-space:nowrap;transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.tb:hover:not(:disabled){background:var(--hover)}
.tb:disabled{opacity:.4}
.tb[aria-pressed="true"]{background:var(--accent-soft);color:var(--accent-text)}
.tb-done{background:var(--accent);color:var(--accent-ink)}.tb-done:hover:not(:disabled){background:var(--accent-hover)}
.tb .ab{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 4px;border-radius:var(--r-sm);background:var(--raised);font:700 var(--fs-micro)/1 var(--font-code)}
.tb[aria-pressed="true"] .ab{background:var(--accent);color:var(--accent-ink)}
.fsep{flex:none;width:1px;height:20px;background:var(--line);margin:0 3px}
.navbtn{position:absolute;top:50%;width:42px;height:42px;margin-top:-21px;border-radius:50%;display:grid;place-items:center;background:var(--glass);border:1px solid var(--line);box-shadow:var(--pop);color:var(--text);opacity:0;transition:opacity var(--t-base) var(--ease),background var(--t-fast) var(--ease);z-index:4}
.stage:hover .navbtn,.navbtn:focus-visible{opacity:1}
@media (hover:none){.navbtn{opacity:.92}}
.navbtn:hover{background:var(--surface-1)}
.navbtn.prev{left:12px}.navbtn.next{right:12px}
.toasts{position:absolute;left:50%;top:calc(var(--top-h) + var(--tools-h) + 12px);transform:translateX(-50%);z-index:30;pointer-events:none;width:max-content;max-width:calc(100% - 24px)}
.toast{pointer-events:auto;position:relative;overflow:hidden;display:flex;align-items:center;gap:12px;min-height:44px;padding:6px 7px 6px 13px;border-radius:var(--r-md);background:var(--toast);color:var(--toast-fg);box-shadow:var(--pop);animation:drop var(--t-base) var(--ease);line-height:1.3}
@keyframes drop{from{opacity:0;transform:translateY(-6px)}}
.toast>.ic{color:var(--bar-live)}
.toast-text{min-width:0}.toast-main{font-weight:600}.toast-sub{color:var(--toast-muted);font-size:var(--fs-small)}
.toast .btn{flex:none;background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.12);color:var(--toast-fg);box-shadow:none}
.toast .btn:hover{background:rgba(255,255,255,.14)}
.toast .btn-primary{background:var(--accent);color:var(--accent-ink);border-color:transparent}
.toast-prog{position:absolute;left:0;bottom:0;height:3px;width:100%;background:var(--cyan);transform-origin:left;animation:drain linear forwards}
@keyframes drain{from{transform:scaleX(1)}to{transform:scaleX(0)}}
.film{flex:none;display:flex;align-items:center;gap:10px;height:84px;padding:0 16px;border-top:1px solid var(--line);background:var(--chrome);overflow-x:auto;overflow-y:hidden}
.film[hidden]{display:none}
.fi{position:relative;flex:none}
.fi-btn{position:relative;display:block;height:58px;border-radius:var(--r-md);overflow:hidden;background:var(--raised);box-shadow:0 0 0 1px var(--pane-line);transition:box-shadow var(--t-fast) var(--ease),transform var(--t-fast) var(--ease),opacity var(--t-fast) var(--ease);opacity:.78}
.fi-btn:hover{opacity:1}
.fi.focus .fi-btn{opacity:1;box-shadow:0 0 0 2px var(--accent-line)}
.fi-num{position:absolute;left:4px;bottom:4px;height:17px;min-width:17px;padding:0 4px;border-radius:var(--r-sm);background:var(--tag);color:#fff;font:600 var(--fs-micro)/17px var(--font-code);text-align:center}
.insp{grid-area:insp;min-height:0;overflow:auto;border-left:1px solid var(--line);background:var(--chrome)}
.sec{padding:16px 18px 18px;border-bottom:1px solid var(--line-soft);scroll-margin-top:50px}
.sec-head{display:flex;align-items:center;gap:10px;margin-bottom:12px;min-width:0}
.sec-titles{min-width:0;display:flex;flex-direction:column}
.sec-title{font-size:var(--fs-read);font-weight:600;letter-spacing:-.01em;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sec-sub{color:var(--muted);font-size:var(--fs-small)}
.sec-hint{color:var(--muted);font-size:var(--fs-ui);margin:10px 0 0}
.insp-toggle{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:8px;width:100%;height:42px;padding:0 14px;background:var(--chrome);border-bottom:1px solid var(--line-soft);font-weight:600;color:var(--muted)}
@media (min-width:901px){.insp-toggle{display:none}}
.field{margin-top:16px}
.field-label{display:flex;align-items:center;gap:8px;margin-bottom:7px;font-size:var(--fs-small);font-weight:600;color:var(--muted)}
.field-label .hint{font-weight:400;color:var(--muted)}
.field-input{width:100%;height:34px;padding:0 10px;border-radius:var(--r-md);border:1px solid var(--line-field);background:var(--surface-2);color:var(--text);font:inherit;font-size:var(--fs-ui);transition:border-color var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease)}
.ta{display:block;width:100%;min-height:72px;max-height:260px;resize:none;field-sizing:content;padding:9px 11px;border-radius:var(--r-md);border:1px solid var(--line-field);background:var(--surface-2);color:var(--text);font:inherit;font-size:var(--fs-ui);line-height:1.5;transition:border-color var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease)}
.field-input::placeholder,.ta::placeholder{color:var(--muted)}
.field-input:hover,.ta:hover{border-color:var(--muted)}
.field-input:focus-visible,.ta:focus-visible{border-color:var(--accent-line);outline:2px solid var(--focus);outline-offset:2px;border-radius:var(--r-md);box-shadow:var(--glow-cyan)}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{display:inline-flex;align-items:center;gap:5px;min-height:28px;padding:3px 11px;border-radius:var(--r-pill);background:var(--surface-1);box-shadow:inset 0 0 0 1px var(--line-strong);font-size:var(--fs-ui);font-weight:600;color:var(--text);text-align:left;transition:background var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.chip:hover{box-shadow:inset 0 0 0 1px var(--line-field)}
.chip .ic{display:none}
.chip[aria-pressed="true"]{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--accent-line);color:var(--accent-text)}
.chip[aria-pressed="true"] .ic{display:block}
.chip.bad[aria-pressed="true"]{background:linear-gradient(var(--rej-soft),var(--rej-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--rej-line);color:var(--rej)}
.chip.good[aria-pressed="true"]{background:linear-gradient(var(--acc-soft),var(--acc-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--acc-line);color:var(--acc)}
.callout{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:var(--r-md);background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line);color:var(--muted);font-size:var(--fs-ui)}
.callout .ic{margin-top:1px}
.callout b{color:var(--text);font-weight:600}
.callout.c-acc{background:linear-gradient(var(--acc-soft),var(--acc-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--acc-line);color:var(--text)}.callout.c-acc>.ic,.callout.c-acc b{color:var(--acc)}
.callout.c-edt,.callout.c-warn{background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--edt-line);color:var(--text)}.callout.c-edt>.ic,.callout.c-edt b,.callout.c-warn>.ic,.callout.c-warn b{color:var(--edt)}
.callout.c-rej{background:linear-gradient(var(--rej-soft),var(--rej-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--rej-line);color:var(--text)}.callout.c-rej>.ic,.callout.c-rej b{color:var(--rej)}
.callout.c-info{background:linear-gradient(var(--info-soft),var(--info-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--info-line);color:var(--text)}.callout.c-info>.ic,.callout.c-info b{color:var(--info)}
.disclose{display:flex;align-items:center;gap:7px;height:32px;padding:0 8px;margin:0 -8px;border-radius:var(--r-md);color:var(--muted);font-weight:600;font-size:var(--fs-ui);width:calc(100% + 16px)}
.disclose:hover{background:var(--hover);color:var(--text)}
.disclose .ic.chev{margin-left:auto;transition:transform var(--t-base) var(--ease)}
.disclose[aria-expanded="true"] .ic.chev{transform:rotate(180deg)}
.ocard{position:relative;display:flex;align-items:center;gap:11px;width:100%;min-height:46px;padding:8px 12px 8px 9px;border-radius:var(--r-md);background:var(--surface-1);box-shadow:inset 0 0 0 1px var(--line-strong);text-align:left;transition:background var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.ocard:hover{box-shadow:inset 0 0 0 1px var(--line-field)}
.card-ico{display:grid;place-items:center;width:30px;height:30px;border-radius:var(--r-md);background:var(--surface-3);color:var(--muted);flex:none;transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.card-text{flex:1;min-width:0;display:flex;flex-direction:column}
.card-title{font-weight:600;font-size:var(--fs-ui)}
.card-sub{color:var(--muted);font-size:var(--fs-small);line-height:1.35}
.card-mark{width:18px;height:18px;border-radius:50%;flex:none;display:grid;place-items:center;box-shadow:inset 0 0 0 1.5px var(--line-field);color:transparent;transition:background var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.ocard[aria-checked="true"],.ocard[aria-pressed="true"]{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--accent-line)}
.ocard[aria-checked="true"] .card-ico,.ocard[aria-pressed="true"] .card-ico{background:var(--accent);color:var(--accent-ink)}
.ocard[aria-checked="true"] .card-mark,.ocard[aria-pressed="true"] .card-mark{background:var(--accent);box-shadow:inset 0 0 0 1px var(--accent-edge);color:var(--accent-ink)}
.sheet{padding:0;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1);color:var(--text);width:min(740px,calc(100vw - 32px));max-width:none;max-height:calc(100dvh - 48px);box-shadow:var(--pop);overflow:hidden;font-family:var(--font-ui);font-size:var(--fs-ui);line-height:1.45}
.sheet[open]{display:flex;flex-direction:column;animation:sheet var(--t-base) var(--ease)}
.sheet::backdrop{background:var(--overlay);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px)}
@keyframes sheet{from{opacity:0;transform:translateY(10px) scale(.99)}}
.sheet-sm{width:min(520px,calc(100vw - 32px))}.sheet-md{width:min(680px,calc(100vw - 32px))}
.sheet-head{position:relative;display:flex;align-items:flex-start;gap:12px;padding:20px 20px 14px 22px}
.sheet-head::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--strip)}
.sheet-titles{flex:1;min-width:0}
.sheet-title{font:700 var(--fs-title)/1.25 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.sheet-sub{color:var(--muted);margin-top:3px}
.sheet-body{flex:1 1 auto;min-height:0;overflow:auto;padding:6px 22px 16px}
.sheet-foot{display:flex;align-items:center;gap:10px;padding:14px 20px 16px 22px;border-top:1px solid var(--line-soft);background:var(--surface-1)}
.foot-note{color:var(--muted);font-size:var(--fs-small)}
.keys{display:grid;grid-template-columns:auto 1fr;gap:9px 18px;align-items:center;padding:12px 0 6px}
.keys dt{display:flex;gap:4px;justify-content:flex-end;align-items:center;color:var(--muted)}
.keys dd{margin:0;color:var(--muted)}
.keys .kbd{display:inline-flex;height:22px;min-width:22px}
.cmp{user-select:none;-webkit-user-select:none}
.cmp img{-webkit-user-drag:none}
.cmp-top img{width:100%;height:100%;object-fit:cover}
.cmp-handle{touch-action:none}
.cmp:has(input:focus-visible) .cmp-handle::after{outline:2px solid var(--focus);outline-offset:2px}
.plain{display:none;max-width:var(--page-w);margin:0 auto;padding:28px 16px 64px;font-size:var(--fs-read)}
.plain.show{display:block}
:where(.plain) h1{margin:0 0 var(--sp-2);font:700 var(--fs-head)/1.2 var(--font-brand);letter-spacing:-.02em;word-spacing:-.22em}
:where(.plain) h2{margin:var(--sp-5) 0 var(--sp-2);font:700 var(--fs-title)/1.25 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
:where(.plain) a{color:var(--link)}
:where(.plain) code{font-family:var(--font-code);font-size:.92em}
:where(.plain) label{display:block;margin:14px 0 4px;font-weight:600}
:where(.plain) table{width:100%;border-collapse:collapse;font-size:var(--fs-ui)}
:where(.plain) th,:where(.plain) td{padding:6px 8px;border-bottom:1px solid var(--line-soft);text-align:left;vertical-align:top}
:where(.plain) button{min-height:var(--h-touch);margin-top:var(--sp-4);padding:0 20px;border:0;border-radius:var(--r-md);background:var(--accent);color:var(--accent-ink);font:600 var(--fs-read)/1 var(--font-ui);cursor:pointer}
@media (max-width:900px){
:root{--tools-h:46px}
.wide-only{display:none}
.shell{grid-template-columns:minmax(0,1fr);grid-template-rows:var(--top-h) var(--tools-h) minmax(0,1fr) auto var(--act-h);grid-template-areas:"top" "tools" "stage" "strip" "act"}
.shell-strip{display:flex;overflow-x:auto;overflow-y:hidden;border-right:0;border-top:1px solid var(--line)}
.shell-panel{position:fixed;left:0;right:0;bottom:0;z-index:20;height:45dvh;border-left:0;border-top:1px solid var(--line);box-shadow:var(--pop)}
.tools{padding:0 8px;gap:4px}
.seg-btn{padding:0 9px}
.insp{border-left:0;border-top:1px solid var(--line);box-shadow:0 -8px 24px rgba(0,0,0,.08)}
.insp.min{max-height:none;overflow:hidden}
.insp.min>:not(.insp-toggle){display:none}
.film{height:72px;padding:0 10px}.fi-btn{height:50px}
.sheet,.sheet-sm,.sheet-md{width:100vw;max-height:100dvh;height:100dvh;border-radius:0;border:0;margin:0}
}
</style>`;

// --------------------------------------------------------------------------------------- the design kit's types

// The kit's types live beside its page code (review-kit.page.d.mts); importers keep reading them from here.
export type { KitChild, KitAttr, KitListeners, KitProps, KitRadioOption, KitSheetHead, KitHelpRow, KitStore, KitSendState, KitSendNote, KitBox, KitToastAction, KitToast, KitToaster, KitLensPic, KitLens, KitWave, KitWavePaint, KitCompare, KitCompareFrame, KitRouteView, KitRouter, ReviewKit, ReviewKitFn } from './review-kit.page.mjs';

// -------------------------------------------------------------------------------------------- the design kit (script)

// The kit in the browser is reviewKit (review-kit.page.mjs, sent as source text). The UI kit's icon map must fit
// the shape the kit reads (KitIcons); this check is types only and erases.
type Pin<T extends true> = T;
type _KitIcons = Pin<typeof ICON extends KitIcons ? true : false>;

/** The kit as a script expression: a page's nonce'd script runs `(pageApp)(${KIT_SCRIPT})`. */
export const KIT_SCRIPT = `(${reviewKit.toString()})(${jsonForScript(ICON)})`;

/**
 * A page's one inline script: its app, run with the kit as its argument, under the response's CSP nonce.
 * @param app the page's app: `function (K) { … }`, self-contained (sent as source text)
 */
export const appScript = (app: (K: ReviewKit) => void, nonce: string) => `<script nonce="${escapeHtml(nonce)}">(${app.toString()})(${KIT_SCRIPT});</script>`;
