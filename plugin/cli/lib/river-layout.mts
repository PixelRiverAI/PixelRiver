import { MARK_SVG, UI_TOKENS } from './ui-kit.mts';

// Static shell. No imported labels, styles, markup or URLs are interpolated here.
export const editorHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PixelRiver · Release editor</title><link rel="stylesheet" href="/editor.css"><script defer src="/editor.js"></script></head>
<body>
<header>
  <div class="brand">${MARK_SVG(32)}
    <div><strong id="title">PixelRiver</strong><small id="subtitle">Release editor</small></div></div>
  <nav id="modes" hidden><button id="play">▶ Play</button><button id="edit">✎ Edit</button></nav>
  <div class="row right"><button id="about">Credits</button>
    <button class="primary" id="working" title="Save editable copy (Ctrl+S)" hidden>Save editable copy</button>
    <button id="export" hidden>Export</button></div>
</header>
<main>
  <aside id="finder" hidden>
    <h2>Objects <span id="count"></span></h2>
    <input id="search" type="search" placeholder="Find an object…" maxlength="250" aria-label="Find an object">
    <nav><button id="all" aria-pressed="true">All</button><button id="frame" disabled>In frame</button></nav>
    <div class="row"><select id="kind" aria-label="Kind"><option value="">All kinds</option></select>
    <select id="sort" aria-label="Sort"><option value="label">Name</option><option value="distance">Nearest</option><option value="layer">Layer</option></select></div>
    <div id="objects"></div>
    <div class="row" id="pager"><button id="prev">Previous</button><button id="next">Next</button></div>
  </aside>
  <section id="center">
    <div id="toolbar" class="row" hidden>
      <button id="undo" title="Undo (Ctrl+Z)">↶ Undo</button><button id="redo" title="Redo (Ctrl+Shift+Z)">↷ Redo</button>
      <span class="spacer" id="split"></span><button id="orient">Rotate</button><button id="restart">Restart</button><button id="sound" aria-pressed="false">Sound off</button>
    </div>
    <div id="stage">
      <article id="intro">
        <img alt="" src="/cover.webp">
        <div><small id="badge"></small><h1 id="name"></h1><p id="description"></p>
        <div class="row"><button class="primary" id="launch">▶ Play</button><button id="create">✎ Edit</button></div>
        <p id="access"></p><details class="asset-credits" id="embedded" hidden></details></div>
      </article>
      <div id="screen" hidden><iframe id="player" title="Isolated game" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
        <canvas id="overlay" hidden aria-label="Click an object to select it"></canvas></div>
    </div>
    <div class="row" id="camera" hidden>
      <button id="left" aria-label="Pan left">←</button><button id="up" aria-label="Pan up">↑</button><button id="down" aria-label="Pan down">↓</button><button id="right" aria-label="Pan right">→</button>
      <button id="minus" aria-label="Zoom out">−</button><button id="reset">Center</button><button id="plus" aria-label="Zoom in">+</button>
    </div>
    <div id="bottom"><span id="status" role="status">Opening release…</span><button id="retry" hidden>Reload preview</button></div>
  </section>
  <aside id="inspector" hidden>
    <h2>Inspector</h2>
    <div id="details"></div>
    <button id="custom" hidden>Open game editor</button>
    <div id="fields"></div>
  </aside>
</main>
<dialog id="credits" aria-labelledby="creditsTitle"><div class="row"><h2 id="creditsTitle">Credits &amp; lineage</h2><button id="close">Close</button></div><div id="sources"></div></dialog>
<dialog id="save" aria-labelledby="saveTitle"><h2 id="saveTitle"></h2><form id="form">
  <div class="row" id="edition"><canvas id="art" hidden aria-label="New cover"></canvas><p id="summary"></p></div>
  <label>Title<input id="newTitle" maxlength="160" required autofocus></label>
  <div class="row"><label>Release ID<input id="slug" maxlength="63" required pattern="[a-z0-9]+(-[a-z0-9]+)*"></label>
  <label>Version<input id="version" type="number" min="1" max="2147483647" required></label></div>
  <label>Description<textarea id="newDescription" maxlength="4096" rows="2" placeholder="Optional · What makes this edition yours?"></textarea></label>
  <label>Play hint<textarea id="newHint" maxlength="2048" rows="2" placeholder="Optional · How to play and win"></textarea></label>
  <details class="asset-credits" id="saveCredits" hidden></details>
  <label id="permissions" class="row"><input id="remix" type="checkbox" aria-describedby="destination">Allow remixes through a feed</label>
  <div id="outputs"><div id="local"><strong>Editable</strong><code id="localFile"></code></div>
    <div id="publish"><strong id="format"></strong><code id="outputFile"></code></div></div>
  <p id="destination"></p>
  <p id="feedback" role="alert"></p>
  <div class="row right"><button type="button" id="cancel">Cancel</button><button class="primary" id="write">Save copy</button></div>
</form></dialog>
</body></html>`;

export const editorStyle = `
${UI_TOKENS}
*{box-sizing:border-box;min-width:0} [hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 var(--font-ui);height:100dvh;display:flex;flex-direction:column}
header,.brand,.row,nav,h2,#bottom{display:flex;align-items:center;gap:8px}
header{padding:12px 20px;border-bottom:1px solid var(--line);background:var(--surface);justify-content:space-between;display:grid;grid-template-columns:1fr auto 1fr}
.brand strong{font-size:16px;display:block;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}
small,#count,#status,#destination{color:var(--muted);font-size:12px}
.row.right{justify-content:end}header>.right{grid-column:3}.spacer{flex:1}
button,select,input,textarea{font:inherit;color:inherit;border:1px solid var(--line-field);background:var(--well);border-radius:9px;padding:8px 11px;min-height:37px}
button{cursor:pointer;font-weight:600;line-height:1.25;overflow-wrap:anywhere}button:hover:not(:disabled){border-color:var(--live);color:var(--live)}button:disabled{opacity:.42;cursor:default}
button:focus-visible,select:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--live);outline-offset:2px}
button.primary,button.primary:hover:not(:disabled){color:var(--accent-ink);background:var(--accent);border-color:var(--accent-line)}button.primary:hover:not(:disabled){background:var(--accent-hover)}
button[aria-pressed=true]{background:var(--info-soft);color:var(--live);border-color:var(--info-line)}
input,select,textarea{width:100%;background:var(--bg)}textarea{resize:vertical}input[type=checkbox]{width:21px;min-height:21px;margin:0;accent-color:var(--live)}
input[type=range]{padding:0;accent-color:var(--live)}input[type=color]{height:42px;padding:4px}
nav{padding:4px;gap:3px;background:var(--bg);border-radius:12px}nav button{background:none;border-color:transparent;flex:1;padding-inline:14px;white-space:nowrap}
main{display:grid;grid-template-columns:clamp(228px,19vw,315px) minmax(0,1fr) clamp(272px,22vw,360px);min-height:0;flex:1}
aside{background:var(--surface);display:flex;flex-direction:column;gap:12px;padding:18px 15px;overflow:auto;border-right:1px solid var(--line)}
#inspector{border-left:1px solid var(--line);border-right:0}
h2{justify-content:space-between;font-size:16px;letter-spacing:-.02em;margin:0}h3{margin:6px 0;font-size:19px}
#finder select{font-size:13px;padding:6px}#objects{display:grid;gap:3px;overflow:auto;min-height:100px;grid-auto-rows:max-content;align-content:start}
#objects button{text-align:left;border:1px solid transparent;background:none;display:grid;gap:2px;padding:10px}
#objects button[aria-pressed=true]{background:var(--info-soft);border-color:var(--info-line)}#objects small{font-weight:400}
#pager button{flex:1}#details,.control,article,dialog,#sources{overflow-wrap:anywhere}
#details small,#badge{color:var(--live);font-weight:700;letter-spacing:.1em;text-transform:uppercase}
#fields{display:grid;gap:12px}#fields>button{color:var(--live)}.control{border-top:1px solid var(--line);padding-top:12px;display:grid;gap:7px}
.control .row{justify-content:space-between}.control .row button{font-size:12px;min-height:28px;padding:4px 8px}.control.changed{border-color:var(--live)}
.control input[type=number]{max-width:105px}label{display:grid;gap:5px;font-weight:600}label.row{display:flex}
#center{display:flex;flex-direction:column;min-height:0}
#toolbar,#bottom,#camera{padding:10px 14px;flex-wrap:wrap;justify-content:center}
#toolbar button,#camera button{font-size:13px;padding:7px 10px}
main:has(#finder[hidden]){grid-template-columns:minmax(0,1fr)}
#stage{position:relative;min-height:0;flex:1;display:grid;align-items:center;justify-items:center;overflow:auto;container-type:size;
 background:radial-gradient(ellipse at 45% 50%,var(--wash-b),transparent 75%),radial-gradient(var(--line) 1px,transparent 1px);background-size:auto,18px 18px}
article{border:1px solid var(--line-strong);border-radius:15px;width:min(92%,560px);max-height:95cqh;overflow:auto;background:var(--surface);box-shadow:var(--shadow-lg)}
article img{display:block;width:100%;max-height:44cqh;object-fit:contain;background:var(--stage)}
article>div{padding:22px 26px}article button{flex:1;min-height:46px}h1{margin:7px 0;font:700 32px/1.1 var(--font-brand);letter-spacing:-.04em}
p{color:var(--muted);line-height:1.55;margin:8px 0 16px}#access{font-size:13px;margin:16px 0 0}
#screen{position:relative;height:min(97cqh,173cqw);aspect-ratio:9/16;background:var(--stage);outline:1px solid var(--line-field);overflow:hidden;border-radius:13px;box-shadow:var(--shadow-md)}
#screen.landscape{height:min(97cqh,54cqw);aspect-ratio:16/9}
iframe,#overlay{display:block;position:absolute;inset:0;width:100%;height:100%;border:0}#overlay{touch-action:none;cursor:crosshair}
#screen.capturing{border-radius:0}#screen.capturing #overlay{visibility:hidden}
#bottom{min-height:45px;text-align:center;overflow-wrap:anywhere}#status.error,#feedback{color:var(--edt)}
#status{font-size:13px;max-height:3em;overflow:auto}#status.saved{color:var(--acc);font-weight:600}
dialog{color:inherit;background:var(--surface);padding:20px 24px;border:1px solid var(--line-strong);border-radius:15px;width:min(94vw,520px);box-shadow:var(--shadow-lg)}dialog::backdrop{background:var(--overlay)}
form{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;margin-top:14px}form p{margin:0}
form>.row>label:first-child{flex:1}#version{width:96px}#feedback{height:2.9em;overflow:auto;font-size:13px}
#sources>div{padding:14px 0;border-bottom:1px solid var(--line)}#sources small{display:block}
#embedded{margin-top:12px;border-top:1px solid var(--line)}
.asset-credits{font-size:13px}.asset-credits summary{cursor:pointer;color:var(--live);font-weight:600;padding-block:7px}
.asset-credits summary:focus-visible{outline:2px solid var(--live);outline-offset:2px}
.asset-credits div{white-space:pre-line;background:var(--well);border-radius:9px;padding:10px 12px;margin-bottom:6px}
#save{width:min(94vw,620px)}
#edition{gap:14px;font-size:13px}#art{max-width:32%;max-height:82px;border-radius:6px;object-fit:contain}
#outputs{display:grid;gap:4px}#outputs>div{display:flex;gap:12px;align-items:baseline;padding:6px 10px;color:var(--muted);border-left:3px solid var(--line)}
#outputs strong{min-width:85px}#outputs code{font:12px var(--font-code)}
@media(max-width:580px){#outputs>div{display:grid;gap:2px}#outputs>div:not(.chosen),#feedback:empty{display:none}}
#outputs .chosen{background:var(--info-soft);border-color:var(--live);color:var(--live)}
#destination{font-size:13px;min-height:3.1em}#destination.warning{color:var(--edt)}
#write{min-width:min(184px,60%)}#credits>.row{justify-content:space-between}
.control:has([aria-invalid=true]){border-color:var(--edt)}
input[aria-invalid=true],input[aria-invalid=true]:focus-visible{outline:2px solid var(--edt);background:var(--edt-soft)}
.range{font:12px/1.45 var(--font-code);color:var(--muted)}.range.problem{color:var(--edt);font-weight:700}
#badge,#details small,#subtitle,#count{font-family:var(--font-code)}
#badge:before{content:'◆';margin-right:8px;color:var(--accent-text)}
header{box-shadow:inset 0 3px var(--accent);grid-template-columns:minmax(0,1fr) auto minmax(max-content,1fr)}
header button{white-space:nowrap}
#subtitle{display:block;text-overflow:ellipsis;white-space:nowrap;overflow:hidden;margin-top:3px}
#objects button:hover:not([aria-pressed=true]){background:var(--hover)}
@media(prefers-reduced-motion:no-preference){
  @keyframes arrive{from{opacity:0;transform:translateY(6px)}}
  @keyframes confirm{from{background:var(--acc-soft);transform:translateY(-3px)}}
  article,dialog[open]{animation:arrive var(--t-base) var(--ease)}
  #status.saved{animation:confirm .45s var(--ease)}
  button{transition:color var(--t-fast),background-color var(--t-fast),transform var(--t-press)}
  button:active:not(:disabled){transform:translateY(1px)}
}
@media(max-height:850px){article:has(#embedded[open]) img{max-height:36cqh}article>div{padding-block:15px}}
@media(max-height:800px),(max-width:580px){dialog{padding:14px 20px}form{gap:6px;margin-top:8px}form textarea{height:48px}#art{max-height:56px}form input,form textarea{padding-block:5px}#feedback{height:1.6em}}
@media(max-height:700px),(max-width:360px){#save{width:min(94vw,610px);padding:12px 14px}form{gap:4px}#save label{gap:2px}#art{max-height:42px}#outputs>div{padding-block:3px}}
@media(max-width:1050px){header{grid-template-columns:minmax(0,1fr) auto auto}}
@media(max-width:960px){header{padding:9px 11px}main{grid-template-columns:205px minmax(0,1fr) 240px}aside{padding:12px 10px}#toolbar{gap:4px;padding:6px}#toolbar button{padding:6px}nav button{padding-inline:9px}.brand svg{display:none}}
@media(max-width:760px){body{height:auto}header{display:flex;flex-wrap:wrap}.brand{max-width:45vw}header>.right{flex-wrap:wrap}main{display:flex;flex-wrap:wrap}#center{order:-1;width:100%;height:78dvh}aside{width:50%;max-height:70dvh}#finder .row{flex-wrap:wrap}}
@media(max-width:760px){#center:has(#intro:not([hidden])){height:calc(100dvh - 64px)}article>div{padding:16px}article h1{font-size:26px}}
@media(max-width:490px){aside{width:100%;max-height:58dvh}#inspector{order:0}#finder{order:1}}
`;
