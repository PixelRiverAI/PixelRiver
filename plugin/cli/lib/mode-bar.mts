// Navigation shared by the game window and the project page.
export { modeBar } from './mode-bar.page.mjs';
export type { ModeBarFn, ModeEntry, ModeHost, Mode } from './mode-bar.page.mjs';
export const MODE_BAR_CSS = `
:root{--pr-top:52px;--pr-bottom:0px}
.pr-bar,.pr-modes,.pr-tools,.pr-brand,.pr-bar button,.pr-palette button,.pr-query,.pr-row{display:flex;align-items:center}
.pr-bar[hidden],.pr-bar [hidden]{display:none}
.pr-bar{position:sticky;top:0;z-index:65;isolation:isolate;flex:none;height:var(--pr-top);padding:0 18px 0 12px;gap:16px;justify-content:space-between;background:var(--bar-bg);color:var(--bar-text);box-shadow:inset 0 -1px var(--bar-line);font:500 var(--fs-ui)/1.25 var(--font-ui)}
.pr-brand,.pr-tools{flex:1;min-width:0}
.pr-bar button,.pr-palette button{font:inherit;cursor:pointer;color:inherit;gap:7px;border:none;background:transparent;justify-content:center;padding:0 9px;border-radius:var(--r-lg);height:36px;min-width:34px}
.pr-bar button:hover{background:var(--bar-fill);color:var(--bar-strong)}
.pr-bar button:focus-visible,.pr-palette button:focus-visible{outline:2px solid var(--bar-live);outline-offset:-2px}
.pr-bar button.pr-project{min-width:0;font-weight:600;color:var(--bar-strong);padding:0 6px}
.pr-title,.pr-result span,.pr-result small{white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}
.pr-bar svg,.pr-palette svg{flex:none}
.pr-modes{gap:3px}
.pr-modes button{position:relative;padding:0 15px;font-weight:600}
.pr-modes button[aria-current]{color:var(--bar-strong);background:var(--toast)}
.pr-modes button[aria-current] svg{color:var(--bar-live)}
.pr-tools{gap:4px;justify-content:flex-end}
.pr-tools .pr-search{height:32px;padding:0 8px;box-shadow:inset 0 0 0 1px var(--bar-line);gap:8px}
.pr-search kbd{font:11px var(--font-ui);color:var(--bar-text);margin-left:7px;background:none;border:0;padding:0;box-shadow:none}
.pr-count{border-radius:var(--r-lg);background:var(--bar-live);color:var(--bar-bg);min-width:17px;padding:2px 4px;font-size:var(--fs-micro);font-weight:700}
.pr-palette{color:var(--text);padding:0;max-width:calc(100vw - 24px);width:568px;background:var(--surface-1);border:1px solid var(--line-strong);border-radius:var(--r-lg);margin:min(14dvh,112px) auto auto;box-shadow:var(--pop);font:500 14px/1.45 var(--font-ui);overflow:hidden}
.pr-palette::backdrop,.pr-options::backdrop{background:var(--overlay)}
.pr-query{gap:12px;padding:10px 14px;border-bottom:1px solid var(--line);color:var(--muted)}
.pr-query input{flex:1;min-width:0;color:var(--text);font:400 16px/1.5 var(--font-ui);padding:6px 0;background:transparent;border:0;outline:none;box-shadow:none}
.pr-results{max-height:min(54dvh,468px);overflow:auto;overscroll-behavior:contain;padding:6px 8px}
.pr-group,.pr-hint,.pr-blank{font-size:var(--fs-small);padding:10px 12px;color:var(--muted)}
.pr-group{font-weight:650;padding-bottom:5px}
.pr-hint{border-top:1px solid var(--line);white-space:pre-wrap}
.pr-row{border-radius:var(--r-lg)}
.pr-row:hover,.pr-dismiss:hover{background:var(--hover)}
.pr-row.is-current{background:var(--accent-soft)}
.pr-palette .pr-result{flex:1;gap:11px;min-width:0;justify-content:start;height:41px;padding-left:12px}
.pr-result svg{color:var(--accent-text)}
.pr-result small{margin-left:auto;color:var(--muted);max-width:42%}
.pr-row .pr-pin{color:var(--muted)}
.pr-row .pr-pin:hover,.pr-row .pr-pin[aria-pressed=true]{color:var(--accent-text)}
.pr-pin[aria-pressed=true] svg{fill:currentColor}
@media(max-width:970px){.pr-tools .pr-search{box-shadow:none}.pr-search span,.pr-search kbd{display:none}.pr-bar{padding:0 8px;gap:6px}.pr-modes button{padding:0 10px}.pr-tools{flex:0 0 auto;gap:0}}
@media(max-width:680px){
 :root{--pr-top:46px;--pr-bottom:calc(56px + env(safe-area-inset-bottom,0px))}
 .pr-modes{position:fixed;inset:auto 0 0;justify-content:center;height:var(--pr-bottom);background:var(--bar-bg);padding:4px 8px calc(4px + env(safe-area-inset-bottom,0px));box-shadow:inset 0 1px var(--bar-line)}
 .pr-modes button{flex:1;flex-direction:column;height:100%;gap:3px;font-size:var(--fs-small)}
 .pr-tools button,.pr-brand button,.pr-tools .pr-search,.pr-row .pr-pin,.pr-row .pr-result{height:44px}
 .pr-tools button,.pr-brand .pr-logo,.pr-row .pr-pin{min-width:42px}
 .pr-palette{margin:12px auto auto}.pr-hint{display:none}
}
`;
