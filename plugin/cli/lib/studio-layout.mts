export const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PixelRiver Studio</title><link rel="stylesheet" href="studio.css">
<header><strong>◆ &nbsp; PixelRiver</strong><span>Studio &nbsp; / &nbsp; Desktop</span><button id="download" disabled>Save edits for phone</button></header>
<main>
<div id="stage"><iframe id="game" title="Game preview" sandbox="allow-scripts" referrerpolicy="no-referrer" hidden></iframe>
<div id="splash"><small>PRIVATE PREVIEW</small><p id="intro">Open playable copies only from projects you trust. Your progress stays on the phone.</p><button id="launch" hidden>Play preview</button></div>
<nav id="tools" hidden><button id="mode">Freeze</button><button id="restart">Restart</button><button id="audio">Sound off</button></nav></div>
<aside><small>PHONE PROJECT</small><h1 id="title"></h1><p id="pitch"></p><div class="actions"><h2>Tweaks</h2><small id="count"></small>
<button id="undo">Undo</button><button id="redo">Redo</button></div>
<input id="search" aria-label="Search settings" type="search" placeholder="Search settings">
<div id="fields"></div><p role="status" id="note">Try changes here. Save an edits file when ready.</p></aside></main>
<script type="module" src="studio.js"></script></html>`;

export const css = `*{box-sizing:border-box}body{background:#0b0e19;color:#eef3fc;font:15px/1.4 system-ui;margin:0;color-scheme:dark}
header,.actions,nav:not([hidden]),.row{display:flex;align-items:center;gap:10px}header{height:70px;padding:0 24px;gap:22px;border-bottom:1px solid #292f47}
header strong{font-size:19px;color:#77ffe3}header span, p{color:#a8b4ce}button,input,select{font:inherit;color:inherit;background:#272c45;border:1px solid #3a415e;border-radius:11px;padding:9px 13px;accent-color:#82edda}
button{cursor:pointer;font-weight:600}button:hover:enabled{border-color:#82edda}button:disabled{opacity:.45;cursor:default}#download{margin-left:auto}#download:enabled,#launch{background:#7cf4dc;color:#0c1323}
main{height:calc(100dvh - 70px);display:grid;grid-template-columns:1fr minmax(420px,36vw)}
#stage{min-height:0;display:grid;grid-template-rows:1fr auto;justify-items:center;align-items:center;padding:24px;gap:12px;background:radial-gradient(ellipse at 38% 38%,#25223d,transparent 73%)}
iframe{border:none;border-radius:20px;width:min(100%,calc(45dvh - 80px));height:100%;background:#050814;box-shadow:0 12px 60px #03040a99}
#splash{border-radius:22px;background:#151a2b;border:1px solid #373753;max-width:340px;padding:26px}aside{background:#121627;display:flex;flex-direction:column;min-height:0;padding:22px}
small{color:#82edda;font-weight:650;letter-spacing:.05em}h1{font-size:24px;margin:4px 0 10px}h2{font-size:19px;margin-right:auto}h3{color:#c9c6ff;font-size:14px;margin:18px 0 6px}#pitch{max-height:4.2em;overflow:auto;margin:0}#fields{overflow-y:auto;flex:1;scrollbar-color:#454767 transparent}#note{font-size:13px;margin-bottom:0}
section{padding:0 8px 8px 0;border-bottom:1px solid #2b304b}.row{min-height:46px;gap:6px;font-size:14px}.row span{width:36%;overflow-wrap:anywhere}.row input,.row select{flex:1;width:0;min-width:22px;padding:5px}.row input[type=checkbox]{flex:none;width:22px;height:22px;margin-right:auto}.row button{padding:4px 9px}.row button:disabled{opacity:.25}output{color:#82edda;font-variant-numeric:tabular-nums;text-align:right}
@media(max-width:800px){header span{display:none}header{padding:0 12px;gap:6px}header strong{font-size:15px}main{display:block;height:auto}#stage{height:65dvh}aside{min-height:60dvh;padding:14px}iframe{width:min(100%,28dvh)}#fields{max-height:65dvh}}`;
