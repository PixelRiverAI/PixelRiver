export { studio } from './studio.page.mjs';
export type { StudioParts, StudioFn } from './studio.page.mjs';

export const STUDIO_CSS = `
body.pr-shown{padding-bottom:var(--pr-bottom,0px)}
.pr-bar button.st-build{flex:none;height:30px;padding:0 9px;margin-left:5px;gap:6px;border:1px solid var(--bar-line);font-size:var(--fs-small);font-variant-numeric:tabular-nums;white-space:nowrap}
.pr-bar button.st-build[hidden]{display:none}
.st-build svg,.st-build b{color:var(--bar-live)}
.st-history-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.st-history-row strong{margin-right:auto}
.st-build-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,248px),1fr));gap:12px;margin-top:12px}
.st-build-cards article,.st-steer,.st-directions{display:flex;flex-direction:column;gap:8px;overflow-wrap:anywhere;min-width:0}
.st-build-cards article{padding:14px;background:var(--surface-2);border:1px solid var(--line);border-radius:var(--r-lg)}
.st-build-cards img{width:100%;aspect-ratio:16/9;max-height:min(46dvh,420px);object-fit:scale-down;border-radius:var(--r-md);background:var(--bar-bg)}
.st-build-cards .st-history-row{margin-top:auto;padding-top:4px}
.st-build-cards summary{cursor:pointer;color:var(--edt)}
.st-build-cards code{display:block;margin-top:4px;font-size:var(--fs-small)}
.st-history small,.st-directions{color:var(--muted);font-size:var(--fs-small)}
.st-steer{margin-top:18px;padding-top:16px;border-top:1px solid var(--line)}
.st-versions[hidden]~.st-steer{margin-top:4px;padding-top:0;border-top:0}
.st-steer textarea{resize:vertical;width:100%;font:inherit;color:var(--text);background:var(--surface-1);border:1px solid var(--line-field);border-radius:var(--r-md);padding:10px}
.st-history [role=status]{margin-top:10px}
.st-directions b{color:var(--text)}
@media(max-width:970px){.st-build b{display:none}}
@media(max-width:580px){.pr-bar button.st-build{padding:0 4px;margin-left:0}.st-build svg{display:none}}
body.pr-still *,body.pr-still *::before,body.pr-still *::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;scroll-behavior:auto!important}
#objects{height:calc(100dvh - var(--pr-top,0px) - var(--pr-bottom,0px));overflow:auto;overscroll-behavior:contain}
.pr-shown .home,.pr-shown .ws{min-height:calc(100dvh - var(--pr-top,0px) - var(--pr-bottom,0px))}
.pr-shown .ws-bar{top:var(--pr-top,0px)}
#objects .ws-bar{top:0}
.pr-shown .ws .bn{top:var(--pr-top,0px);bottom:var(--pr-bottom,0px)}
.pr-shown .bn-id{display:none}
.ow-draft{color:var(--edt)}
.pr-shown .ws-rhead{top:calc(var(--pr-top,0px) + 52px)}
.pr-shown .ws-bar-in{background:var(--surface-1);color:var(--text);gap:10px}
.pr-shown .ws-nav{margin:0}
.pr-shown .ws-bar::after{background:var(--line);height:1px}
.pr-shown .ws-bar .ws-nav a{color:var(--muted)}
.pr-shown .ws-bar .ws-nav a:hover,.pr-shown .ws-bar .ws-nav a.is-on{background:var(--accent-soft);color:var(--accent-text);box-shadow:none}
.pr-shown .ws-bar .ws-rule{--bar-strong:var(--text);--bar-text:var(--muted);--bar-line:var(--line-strong);--bar-fill:var(--surface-2);--bar-live:var(--info)}
.pr-status{position:fixed;z-index:96;bottom:calc(var(--pr-bottom,0px) + 18px);left:50%;transform:translateX(-50%);background:var(--toast);color:var(--toast-fg);box-shadow:var(--pop);border:1px solid var(--bar-line);border-radius:var(--r-lg);padding:14px 18px;width:max-content;max-width:calc(100% - 32px);font-size:var(--fs-read)}
.pr-status a{margin-left:12px;color:var(--bar-live)}
.pr-options{background:var(--surface-1);color:var(--text);padding:20px;width:min(420px,calc(100vw - 24px));max-height:86dvh;overflow:auto;border:1px solid var(--line-strong);border-radius:var(--r-lg);box-shadow:var(--pop);margin:auto;font:500 14px/1.5 var(--font-ui)}
.pr-options h2{font-size:var(--fs-title);margin:0}
.pr-options p{margin:14px 0;color:var(--muted);font-size:var(--fs-ui)}
.pr-options p:empty{display:none}
.pr-options .btn,.st-setting a{max-width:100%;overflow-wrap:anywhere;height:auto;min-height:36px;white-space:normal}
.pr-heading,.st-setting,.st-brief,.st-lanehead,.st-lanehead a,.st-setting a{display:flex;gap:10px;align-items:center}
.pr-heading,.st-setting,.st-lanehead{justify-content:space-between}
.pr-heading{margin-bottom:16px}
.st-setting{padding:10px 0;border-bottom:1px solid var(--line)}
.st-setting input{accent-color:var(--accent);width:18px;height:18px}
.st-add{display:grid;gap:8px}
.st-add input{min-width:0;padding:10px 12px;border-radius:var(--r-md);background:var(--well);border:1px solid var(--line-field);color:var(--text);font:inherit}
.pr-shown .home{--page-w:1232px}
.home .home-bar{background:transparent;color:var(--text)}
.home .home-bar::after{display:none}
.home .home-bar-in{padding-top:26px;gap:10px}
.home .home-bar-in .home-agent[hidden]+.home-wiki{margin-left:auto}
.home .home-title{color:var(--text);font:700 24px/1.2 var(--font-ui);letter-spacing:-.035em;word-spacing:normal}
.home .home-bar .pill,.home .home-bar .home-wiki{color:var(--text);background:var(--surface-1);border-color:var(--line)}
.home .home-bar .home-wiki{color-scheme:inherit;color:var(--bar-strong);background:var(--bar-fill);border-radius:var(--r-lg);padding:0 10px}
.home .home-bar .home-wiki:hover{background:var(--bar-line)}
.home .home-agent{color:var(--muted);margin:0 8px}
.home .home-agent::before{background:var(--acc);box-shadow:none}
.home .home-agent.is-quiet::before{background:var(--faint)}
.home .home-agent .code{background:var(--surface-2);color:var(--code);box-shadow:none}
.home .home-col{padding-top:12px}
.home .home-said{font-size:var(--fs-read);color:var(--muted)}
.home .home-h,.st-lanehead h2{font:650 17px/1.3 var(--font-ui);letter-spacing:-.02em;word-spacing:normal}
.st-grid{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(300px,1fr);gap:24px;align-items:start}
.st-grid .home-sec{min-width:0;margin:0;scroll-margin-top:calc(var(--pr-top,0px) + 12px)}
.st-grid [aria-labelledby="home-game"]{grid-column:1;grid-row:1}
.st-grid [aria-labelledby="home-turn"]{grid-column:2}
.st-grid .home-now{grid-template-columns:minmax(0,1fr);gap:14px}
.st-grid .home-card,.st-grid .row,.home .st-tile{border-radius:var(--r-lg)}
.st-grid .rows.turns .row{padding:14px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 12px}
.st-grid .rows.turns .row::before{display:none}
.st-grid .rows.turns .row .btn{grid-column:2;justify-self:start}
.st-grid .home-none{border:1px dashed var(--line-strong);padding:20px;border-radius:var(--r-lg);color:var(--muted);font-size:var(--fs-read)}
.st-prompt{margin-top:24px}
.st-brief{padding:8px 10px 8px 16px;background:var(--surface-1);border:1px solid var(--line-strong);box-shadow:var(--shadow);border-radius:var(--r-lg);color:var(--accent-text)}
.st-brief:focus-within{border-color:var(--accent-line)}
.st-brief input{min-width:0;flex:1;font:400 15px/1.5 var(--font-ui);color:var(--text);border:none;background:transparent;outline:none;box-shadow:none}
.st-brief a{display:grid;place-items:center;width:36px;height:36px;color:var(--muted);border-radius:var(--r-md)}
.st-brief a:hover{background:var(--hover)}
.st-lane{margin-top:28px}
.st-lanehead{margin-bottom:12px}
.st-lanehead a{gap:4px;text-decoration:none;color:var(--accent-text);font-weight:600}
.st-rail{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:14px}
.home .st-tile{display:flex;flex-direction:column;min-width:0;overflow:hidden;border:1px solid var(--line);background:var(--surface-1);color:var(--text);text-decoration:none;transition:border-color .14s}
.home .st-tile:hover{border-color:var(--accent-line)}
.st-cover{display:grid;place-items:center;width:100%;aspect-ratio:1.6;background:radial-gradient(ellipse at center,var(--surface-3),var(--surface-2));color:var(--muted);overflow:hidden}
.st-cover img{display:block;width:100%;height:100%;object-fit:contain;min-height:0;max-height:140px}
.st-tile strong,.st-tile small{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding:0 12px}
.st-tile strong{margin-top:9px;font-weight:600}
.st-tile small{margin:2px 0 10px;font-size:var(--fs-small);color:var(--muted)}
.st-tile>.ow-cover{width:100%}
.st-small .st-cover,.st-small .ow-cover{display:none}
.st-recent>.btn{margin-top:16px}
@media(max-width:900px){
 .home .home-bar-in{padding-top:16px}
 .home .home-pills,.home .home-agent{order:2;flex:1 1 100%;margin:0}
 .home .home-id{flex:1}
 .st-rail{grid-template-columns:repeat(3,minmax(0,1fr))}
 .st-grid{gap:16px}
}
@media(max-width:760px){
 .pr-shown .ws-dock{z-index:75}
 .st-grid{display:flex;flex-direction:column;align-items:stretch;gap:24px}
 .st-grid .home-sec:not(.is-wait)[aria-labelledby="home-turn"]{order:2}
 .st-rail{display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x proximity;padding-bottom:4px}
 .st-tile{flex:none;width:max(140px,39vw);scroll-snap-align:start}
 .home .home-title{font-size:var(--fs-head)}
 .st-brief{gap:4px;padding:6px 8px 6px 12px}
 .st-brief>svg{display:none}
 .st-brief input{font-size:16px}
 .pr-shown .ws-bar .ws-bar-in{display:flex;flex-wrap:wrap;height:auto;gap:6px;padding:7px 10px}
 .pr-shown .ws-bar .ws-nav{flex:1}
 .pr-shown .ws-bar .ws-rule{order:2;padding-left:6px;margin-left:0}
 .pr-shown .ws-bar .ws-nav a{font-size:var(--fs-small);padding:0 6px}
 .pr-shown .ws-bar .ws-newrun{order:1}
}
@media(max-width:560px){
 .st-grid .rows.turns .row{grid-template-columns:minmax(0,1fr)}
 .st-grid .rows.turns .row .btn{grid-column:1;justify-self:stretch;margin-top:0}
}
@media(max-width:400px){.pr-shown .ws-nav .ws-n{display:none}.pr-shown .ws-bar .ws-newrun{padding:0 6px}}
`;
