import { CHECKER } from './ui-kit.mts';
export { objectWorkshop } from './object-workshop.page.mjs';
export type { ObjectWorkshopHost, ObjectWorkshopApi } from './object-workshop.page.mjs';

export const OBJECT_WORKSHOP_CSS = `
.ow{min-width:0;color:var(--text);--ow-paper:var(--surface-1)}
.ow a{color:inherit;text-decoration:none}
.ow button,.ow select{cursor:pointer}
.ow button:disabled{cursor:default}
.ow svg.ic{flex:none}
.ow h1,.ow h2,.ow p,.ow dl,.ow dd{margin:0}
.ow h1{font-size:var(--fs-head);line-height:1.25;font-weight:700;letter-spacing:-.025em}
.ow h2:not(.sheet-title){font-size:var(--fs-ui);font-weight:650}
.ow-crumbs,.ow-heading,.ow-title,.ow-tools,.ow-bar,.ow-filters,.ow-row,.ow-controls{display:flex;align-items:center;gap:8px;min-width:0}
.ow-crumbs,.ow-title,.ow-name,.ow-card em,.ow-count{color:var(--muted)}
.ow-crumbs{gap:5px;font-size:var(--fs-ui);font-weight:550;flex-wrap:wrap}
.ow-crumbs a,.ow-crumbs span,.ow-clip{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ow-crumbs a{line-height:24px}
.ow-crumbs a:hover,.ow-link:hover{color:var(--accent-text);text-decoration:underline}
.ow-crumbs [aria-current]{color:var(--text);font-weight:650}
.ow-home{max-width:1440px;margin:0 auto;padding:20px clamp(16px,4vw,56px) 28px}
.ow-heading,.ow-row{justify-content:space-between}
.ow-heading{margin:0 0 16px;flex-wrap:wrap}
.ow-filters{flex-wrap:wrap}
.ow-search{display:flex;align-items:center;gap:8px;background:var(--ow-paper);border:1px solid var(--line-strong);border-radius:var(--r-md);padding:0 10px;color:var(--muted)}
.ow-search:focus-within{outline:2px solid var(--focus);outline-offset:1px}
.ow-search input{border:0;background:none;outline:none;min-width:0;width:22ch;max-width:55vw;height:32px;color:var(--text);font:inherit}
.ow-field,.ow select{border:1px solid var(--line-strong);border-radius:var(--r-md);background:var(--ow-paper);padding:0 8px;min-width:0;max-width:100%;font:inherit;height:32px;color:var(--text)}
.ow-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,225px),1fr));gap:16px}
.ow-card{display:flex;flex-direction:column;gap:10px;min-width:0;overflow:hidden;border-radius:var(--r-lg);border:1px solid var(--line);background:var(--ow-paper);padding:0 0 12px}
.ow-card:hover,.ow-related:hover{border-color:var(--accent-line);box-shadow:var(--shadow-sm)}
.ow-cover{position:relative;isolation:isolate;display:grid;place-items:center;color:var(--faint);aspect-ratio:16/10;overflow:hidden;background:radial-gradient(ellipse at center,var(--surface-2),var(--stage));border-bottom:1px solid var(--line-soft)}
.ow-cover img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.ow-cover canvas{position:absolute;max-width:100%;max-height:100%;object-fit:contain;image-rendering:pixelated;width:88%;height:88%}
.ow-cover .pill{position:absolute;top:8px;left:8px;border-color:var(--pane-line);background:var(--glass);color:var(--text)}
.ow-card b,.ow-card em{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 12px}
.ow-card b{font-size:var(--fs-read);font-weight:650}
.ow-card em{margin-top:-6px;font-size:var(--fs-small);font-style:normal}
.ow-empty{display:grid;justify-items:center;align-content:center;gap:10px;padding:32px 12px;text-align:center;color:var(--muted);overflow-wrap:anywhere}
.ow-empty strong{font-size:var(--fs-title);line-height:1.25;color:var(--text)}
.ow-empty p{max-width:46ch}
.ow-empty a{color:var(--accent-text)}
.ow-issue{margin:12px 0;overflow-wrap:anywhere}
.ow-issue summary{cursor:pointer;font-weight:600}
.ow-new .sheet-body{display:grid;gap:16px;padding-top:18px;grid-template-columns:minmax(0,1fr)}
.ow-new .sheet-body label{display:grid;gap:6px;min-width:0;font-weight:600}
.ow-new .sheet-body :is(input,textarea,select){font-weight:400;width:100%;height:36px}
.ow-new .sheet-body textarea{height:84px;resize:vertical;padding:8px 10px;line-height:1.45}
.ow-new .sheet-body h2 span{color:var(--muted);font-weight:400}
.ow-choices{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.ow-choices .btn{padding:0 10px;font-size:var(--fs-small)}
.ow-choices .btn[aria-pressed=true]{color:var(--accent-text);background:var(--accent-soft);border-color:var(--accent-line)}
.ow-detail{display:grid;grid-template-rows:auto minmax(0,1fr) auto;height:100%;min-height:440px;background:var(--chrome)}
.ow-bar{padding:10px 18px;justify-content:space-between;border-bottom:1px solid var(--line)}
.ow-content{min-height:0;min-width:0;display:grid;grid-template-columns:minmax(0,1fr) clamp(300px,26vw,380px)}
.ow-media{min-width:0;min-height:0;display:flex;flex-direction:column}
.ow-set-open{flex:none;white-space:nowrap}
.ow-set{padding:0;width:min(1050px,94vw);max-height:88dvh;border-radius:16px;border:1px solid var(--line);background:var(--surface);color:var(--text);box-shadow:0 18px 80px #0006}
.ow-set[open]{display:flex;flex-direction:column}
.ow-set::backdrop{background:var(--overlay)}
.ow-set header,.ow-set footer,.ow-set-line,.ow-set-line a,.ow-set-picks{display:flex;align-items:center;gap:8px}
.ow-set header,.ow-set footer{padding:14px 20px;flex-wrap:wrap;background:var(--well)}
.ow-set .grow{flex:1}
.ow-set-grid,.ow-idea-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(215px,100%),1fr));gap:14px;overflow:auto;padding:20px}
.ow-set-grid article{border:1px solid var(--line);border-radius:12px;overflow:hidden;min-width:0;padding:10px}
.ow-set-grid article[data-pick=keep]{border-color:var(--acc)}
.ow-set-grid article[data-pick=change]{border-color:var(--accent-line)}
.ow-set-face{display:grid;place-items:center;background:var(--well);height:150px;border-radius:6px}
.ow-set-face>*{width:100%;height:144px;object-fit:contain;image-rendering:pixelated}
.ow-set-line{justify-content:space-between;padding:12px 0;overflow-wrap:anywhere}
.ow-set-line a{font-weight:650}
.ow-set-pair:not([hidden]){display:grid;grid-template-columns:1fr 1fr;gap:14px;padding:16px 20px 0}
.ow-set-pair select{min-width:0;width:100%}
.ow-set-grid.paired .ow-set-face{height:min(36dvh,310px)}
.ow-set-grid.paired .ow-set-face>*{height:min(34dvh,300px);min-width:0}
.ow-set-line small,.ow-set-count,.ow-ideas small{color:var(--muted)}
.ow-set-picks button{flex:1}
.ow-set-picks button[aria-pressed=true]{background:var(--accent);color:var(--accent-ink)}
.ow-set-picks button[data-choice=keep][aria-pressed=true]{background:var(--acc);color:var(--acc-ink)}
.ow-ideas{width:min(480px,94vw)}
.ow-idea-list{grid-template-columns:1fr;gap:8px}
.ow-idea-list button{display:flex;justify-content:space-between;align-items:center;gap:12px;background:var(--well);border:1px solid var(--line);padding:12px;border-radius:8px;color:inherit;font:inherit;text-align:left;cursor:pointer}
.ow-idea-list button:hover{background:var(--raised)}
.ow-views,.ow-tabs{display:flex;flex:none;gap:16px;align-items:center;overflow:auto;min-width:0;border-bottom:1px solid var(--line);padding:0 18px;scrollbar-width:thin}
.ow-views a,.ow-tabs button{display:inline-flex;align-items:center;gap:6px;color:var(--muted);height:42px;line-height:1;font-weight:600;white-space:nowrap;padding:0 2px;border:0;background:none}
.ow-views a:hover,.ow-tabs button:hover{color:var(--text)}
.ow-views a[aria-current],.ow-tabs button[aria-pressed=true]{color:var(--accent-text);box-shadow:inset 0 -2px var(--accent-line)}
.ow-views a:focus-visible,.ow-tabs button:focus-visible{outline-offset:-3px}
.ow-stage{flex:1;min-width:0;min-height:0;position:relative;display:flex;flex-direction:column}
.ow-stage>.ow-empty{flex:1}
.ow-stage>.av{min-height:0;flex:1;grid-template-columns:minmax(0,1fr);grid-template-areas:"bar" "stage";grid-template-rows:auto minmax(0,1fr);gap:0}
.ow-stage .av-top{display:none}
.ow-reveal{display:none}
.ow-stage .av-bar{justify-content:space-between;padding:9px 14px}
.ow-stage .av-stage{height:100%;border:0;border-radius:0;background-color:var(--stage)}
.ow-stage .av-stage[data-ground=checker]{${CHECKER(24)}}
.ow-stage .av-stage:focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
.ow-stage .av-stage:not(.is-panning){cursor:crosshair}
.ow-stage .av-stage.ow-pin [data-fk=art-box]::after,.ow-stage .ow-tiles [data-fk=art-box]::after{content:"";position:absolute;left:var(--ox);top:var(--oy);width:var(--ow);height:var(--oh);border:2px solid var(--focus);box-shadow:0 0 0 1px var(--bg),inset 0 0 0 1px var(--bg)}
.ow-stage .av-stage.ow-pin [data-fk=art-box]::after{width:16px;height:16px;border-radius:50%;transform:translate(-50%,-50%)}
.ow-stage .ow-tiles [data-fk=art-box]::before{content:"";position:absolute;inset:0;background:linear-gradient(to right,var(--line-field) 1px,transparent 1px),linear-gradient(to bottom,var(--line-field) 1px,transparent 1px);background-size:var(--ow) var(--oh);opacity:.8}
.ow-controls{flex:none;flex-wrap:wrap;justify-content:center;padding:10px 14px;border-top:1px solid var(--line);font-size:var(--fs-small);color:var(--muted);font-variant-numeric:tabular-nums}
.ow-row{gap:8px}
.ow-controls .rk-clip-n,.ow-actions:empty{display:none}
.ow-controls .rk-clip button{width:83px}
.ow-controls .bn-poses{width:100%;max-width:950px;padding:0;gap:6px}
.ow-controls .bn-pose{height:clamp(52px,9dvh,82px);max-width:100px}
.ow-stage .bn-pose:focus-visible{outline-offset:-2px}
.ow-controls output{color:var(--text);font-weight:600;overflow-wrap:anywhere}
.ow-controls input[type=range]{min-height:24px;min-width:56px;flex:1 1 100px}
.ow-controls .btn[aria-pressed=true]:not([data-fk=clip-play]){color:var(--accent-text);background:var(--accent-soft);border-color:var(--accent-line)}
.ow-tile{width:44px;height:44px;object-fit:contain;image-rendering:pixelated;border:1px solid var(--line);border-radius:var(--r-sm);${CHECKER(12)}}
.ow-side{min-height:0;min-width:0;display:flex;flex-direction:column;border-left:1px solid var(--line);background:var(--ow-paper)}
.ow-panel{overflow:auto;min-height:0;flex:1;overflow-wrap:anywhere}
.ow-record{overflow:auto;min-width:0;padding:24px max(16px,5%);overflow-wrap:anywhere}
.ow-record>h2{font-size:var(--fs-title);margin-bottom:12px}
.ow-record .ow-log{border:1px solid var(--line);border-radius:var(--r-lg);background:var(--ow-paper);margin-bottom:8px}
.ow-block{padding:16px 18px;border-bottom:1px solid var(--line-soft);display:grid;gap:13px;grid-template-columns:minmax(0,1fr)}
.ow-block h1{font-size:var(--fs-title)}
.ow-block p,.ow-name{line-height:1.5;color:var(--muted)}
.ow-name{font-size:var(--fs-small);margin-bottom:3px}
.ow-property{display:grid;gap:6px;min-width:0}
.ow-property label{font-weight:550;min-width:0}
.ow-property input[type=number]{width:84px;text-align:right;font-variant-numeric:tabular-nums}
.ow-property input[type=range]{min-height:24px;margin:0;width:100%}
.ow-property input[type=checkbox]{width:18px;height:18px;margin:3px;cursor:pointer}
.ow-property .ow-tools{max-width:60%}
.ow-property.is-edit label{color:var(--accent-text)}
.ow-property .ow-field:invalid{border-color:var(--rej)}
.ow-related{display:flex;align-items:center;gap:12px;padding:8px;border-radius:var(--r-md);border:1px solid var(--line);min-width:0}
.ow-related .ow-cover{width:56px;height:48px;flex:none;border-radius:var(--r-sm)}
.ow-related>span:nth-child(2){flex:1;min-width:0}
.ow-related b,.ow-related small{display:block}
.ow-related small{color:var(--muted);font-size:var(--fs-small)}
.ow-tabs{justify-content:space-between;gap:8px;padding-inline:14px;font-size:var(--fs-ui)}
.ow-side .ow-tabs:has(button:nth-child(3)) .num{display:none}
.ow-links h2,.ow-scope,.ow-scope label,.ow-impact,.ow-check{display:flex;align-items:center;gap:7px}
.ow-target.btn{max-width:100%;min-width:0;min-height:32px;height:auto;padding-block:4px}
.ow-switch.sheet{width:min(460px,calc(100vw - 24px));height:fit-content;max-height:calc(100dvh - 24px);margin:auto;border:1px solid var(--line-strong);border-radius:var(--r-lg)}
.pr-brand .ow-drafts{flex:none;font-weight:600;gap:5px}
.ow-total{color:var(--bar-live);font-variant-numeric:tabular-nums}
.ow-list .sheet-body{--ow-paper:var(--surface-1);display:grid;gap:8px;padding-block:12px 14px;grid-template-columns:minmax(0,1fr)}
.ow-list p{margin:0}.ow-list p:empty{display:none}
.ow-list .sheet-head{align-items:center;padding-block:14px}
.ow-list .sheet-head h2{margin:0}
.ow-resume[hidden]{display:none}
.ow-rows{display:grid;grid-template-columns:minmax(0,1fr);gap:2px}
.ow-resume{display:flex;align-items:center;justify-content:space-between;gap:12px;cursor:pointer;text-align:left;border:0;background:transparent;border-radius:var(--r-md);padding:10px;color:var(--text);font:inherit}
.ow-resume:hover{background:var(--surface-1)}
.ow-resume span{min-width:0}
.ow-resume strong{display:block;overflow-wrap:anywhere}
.ow-resume small{display:block;margin-top:4px;color:var(--muted);font-size:var(--fs-small);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ow-resume svg{flex:none}
@media(max-width:970px){.ow-drafts span:not(.ow-total){display:none}}
@media(max-width:360px){.ow-drafts .ow-total{display:none}}
.ow-original{width:100%;resize:vertical;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface-1);color:var(--text);font:inherit;line-height:1.5}
.ow-missing{max-width:560px;margin:6vh auto;display:grid;gap:16px;overflow-wrap:anywhere}
.ow-switch .sheet-body{overflow-wrap:anywhere}
.ow-switch .sheet-foot{flex:none;flex-wrap:wrap}
.ow-target span{white-space:normal;overflow-wrap:anywhere}
.ow-picker .pr-query:has(input:focus-visible){box-shadow:inset 0 -2px var(--focus)}
.ow-picker .pr-row{min-height:44px;justify-content:space-between;gap:12px;overflow-wrap:anywhere;padding:8px 12px;cursor:pointer}
.ow-picker .pr-row[aria-selected=true]{background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent-line)}
.ow-picker .pr-row>div{flex:1;min-width:0}
.ow-picker .pr-row>small,.ow-picker svg{flex:none}
.ow-picker small{display:block;font-size:var(--fs-small);color:var(--muted)}
.ow-picker .pr-blank{margin:0}
@media(pointer:coarse){.ow-target.btn,.ow-picker .pr-query button{min-height:44px}.ow-picker .pr-query button{min-width:44px}}
.ow-links h2{flex-wrap:wrap}
.ow-more-uses{margin:12px 18px 0}
.ow-links h2 small,.ow-check small,.ow-use>small{font-size:var(--fs-small);color:var(--muted);font-weight:450}
.ow-links h2 small,.ow-check small{margin-left:auto}
.ow-links .ow-related .ow-cover{width:42px;height:38px}
.ow-use{display:grid;gap:6px;grid-template-columns:minmax(0,1fr)}
.ow-use[data-affected=false] a,.ow-use[data-affected=false] b{color:var(--muted)}
.ow-check,.ow-use>small{padding-inline:8px;font-size:var(--fs-small)}
.ow-check svg{color:var(--accent-text)}
.ow-check small{text-align:right}
.ow-links .ow-warning{display:block;padding:12px 16px;background:var(--surface-2);text-decoration:underline}
.ow-scope{grid-column:1/-1;min-width:0;flex-wrap:wrap;gap:4px 12px;font-size:var(--fs-small)}
.ow-scope label{min-width:0;max-width:100%;color:var(--muted);font-weight:550}
.ow-scope select{max-width:min(50vw,300px);height:30px;color:var(--text);font-weight:550}
.ow-impact{border:0;background:none;padding:4px 0;font:inherit;font-weight:550;color:var(--accent-text);min-height:30px}
.ow-impact:hover{text-decoration:underline}
.ow-compare{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:var(--r-md);text-align:left;background:var(--accent-soft);border:1px solid var(--accent-line);font:inherit;color:var(--accent-text)}
.ow-compare span{min-width:0;flex:1}
.ow-compare small{display:block;color:var(--text)}
.ow-pins:empty,.ow-matches:empty,.ow-matches[hidden]{display:none}
.st-prompt .ow-matches{margin-top:8px}
.ow-side .ow-pins{display:grid;gap:8px;padding:14px 18px;border-bottom:1px solid var(--line-soft)}
.ow-side .ow-pins:empty{display:none}
.ow-pins .btn{justify-self:start}
.ow-pins .btn[aria-pressed=true],.ow-match[aria-pressed=true]{color:var(--accent-text);border-color:var(--accent-line);background:var(--accent-soft)}
.ow-pins summary{font-weight:600;cursor:pointer;padding:5px 0}
.ow-pins small,.ow-proof p{font-size:var(--fs-small);color:var(--muted)}
.ow-board{margin:0 0 16px;border-block:1px solid var(--line);padding:6px 0}
.ow-strip{display:flex;gap:10px;overflow:auto;padding-block:8px}
.ow-strip>div,.ow-strip a{display:flex;align-items:center;gap:10px}
.ow-strip>div{padding:6px 10px 6px 6px;border:1px solid var(--line);border-radius:var(--r-md);flex:none;max-width:300px;overflow-wrap:anywhere}
.ow-strip .ow-cover{width:48px;height:40px;flex:none}
.ow-style-check{font-size:var(--fs-ui)}
.ow-style-check select{width:100%;margin:8px 0 12px}
.ow-proof{display:grid;gap:8px}
.ow-proof small{display:block}
.ow-proof a{display:inline-flex;align-items:center;gap:4px;color:var(--accent-text);font-weight:600;justify-self:start}
.ow-context{grid-column:1/-1;display:flex;align-items:center;gap:6px 24px;min-width:0;flex-wrap:wrap}
.ow-context:not(:has(.ow-scope,.ow-match)){display:none}
.ow-swatches{display:flex;margin:6px 0;overflow:hidden;border-radius:var(--r-sm)}
.ow-swatches span{height:18px;flex:1}
.ow-matches{grid-column:1/-1;display:flex;gap:6px;align-items:center;color:var(--muted);font-size:var(--fs-small);min-width:0;overflow:auto;scrollbar-width:thin}
.ow-match{display:flex;align-items:center;gap:5px;border-radius:var(--r-md);border:1px solid var(--line);color:var(--muted);background:transparent;padding:5px 8px;font:inherit;cursor:pointer;max-width:230px;flex:none}
.ow-match span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ow-match[aria-pressed=false] span{text-decoration:line-through}
.ow-match:focus-visible{outline-offset:-3px}
.ow-log{border-bottom:1px solid var(--line-soft)}
.ow-log summary{display:flex;align-items:center;gap:10px;cursor:pointer;list-style:none;padding:14px 16px;font-weight:600}
.ow-log summary::-webkit-details-marker{display:none}
.ow-log summary:hover{background:var(--hover)}
.ow-log[open]>summary{color:var(--accent-text)}
.ow-log details[open]>summary svg,.ow-log[open]>summary svg{transform:rotate(90deg)}
.ow-log summary b{flex:1}
.ow-receipt{padding:0 17px 12px;overflow-wrap:anywhere}
.ow-tool{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.ow-tool strong{font-size:17px;line-height:1.35}
.ow-tool span,.ow-log dt,.ow-tool+.ow-operation{color:var(--muted)}
.ow-tool span{font-size:var(--fs-small);font-variant-numeric:tabular-nums}
.ow-operation{margin:2px 0 12px}
.ow-group{border-top:1px solid var(--line-soft);padding:10px 0}
.ow-group h4,.ow-group p,.ow-group dl,.ow-group dd{margin:0;padding:0}
.ow-group h4{font-size:var(--fs-small);font-weight:600;color:var(--accent-text);margin-bottom:4px}
.ow-value{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:10px;align-items:baseline;padding:3px 0}
.ow-value dd{text-align:right;font-variant-numeric:tabular-nums;font-weight:500}
.ow-long dt{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.ow-log .ow-more summary{justify-content:space-between;color:var(--muted);font-weight:500;padding:6px 0}
.ow-more>div{padding:4px 0 10px;white-space:pre-wrap}
.ow-receipt>.ow-more{border-top:1px solid var(--line-soft)}
.ow-receipt>.ow-more summary{padding:10px 0}
.ow-log .btn{margin:0 16px 16px}
.ow-ask{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:6px 12px;padding:10px 18px;border-top:1px solid var(--line);background:var(--ow-paper)}
.ow-compose{display:flex;min-width:0;align-items:center;gap:10px}
.ow-compose svg{color:var(--accent-text)}
.ow-compose textarea{width:100%;min-width:0;min-height:36px;max-height:120px;field-sizing:content;resize:vertical;border:0;background:transparent;color:var(--text);font:inherit;line-height:1.5;padding:8px}
.ow-summary{grid-column:1/-1;display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;color:var(--muted);font-size:var(--fs-small)}
.ow-summary:empty,.ow-summary>*:empty{display:none}
.ow-clip{white-space:normal;display:inline-flex;align-items:center;gap:5px;min-width:0;overflow-wrap:anywhere}
.ow-clip svg{flex:none;color:var(--accent-text)}
.ow-status{color:var(--acc);font-weight:550;overflow-wrap:anywhere}
.ow-status a{color:var(--accent-text);text-decoration:underline;text-underline-offset:2px}
.ow-status.is-review{color:var(--accent-text)}
.ow-status.is-error{color:var(--rej)}
.ow-detail .btn.btn-primary{color:var(--accent-ink)}
@media(max-width:900px){
 .ow-content{grid-template-columns:minmax(0,1fr) 274px}
 .ow-block{padding:12px}
 .ow-tabs{padding-inline:10px;font-size:var(--fs-small)}
 .ow-tabs:has(button:nth-child(3)) svg{display:none}
}
@media(max-height:650px) and (min-width:761px){.ow-controls .bn-poses{display:none}}
@media(max-width:760px),(max-height:500px){
 .ow-detail{height:auto;min-height:100%;grid-template-rows:auto 1fr auto}
 .ow-content{display:flex;flex-direction:column}
 .ow-bar{padding:8px 12px;flex-wrap:wrap}
 .ow-crumbs{font-size:var(--fs-small)}
 .ow-detail .ow-bar{justify-content:space-between}
 .ow-detail .ow-crumbs{flex:1;flex-wrap:nowrap}
 .ow-detail .ow-crumbs a:not(:nth-of-type(2)),.ow-detail .ow-crumbs a:not(:nth-of-type(2))+svg{display:none}
 .ow-detail .ow-bar>.btn{padding:0 8px;font-size:var(--fs-small)}
 .ow-views,.ow-tabs{padding:0 12px}
 .ow-side{border-left:none;border-top:1px solid var(--line)}
 .ow-stage>.av{grid-template-areas:"stage" "bar";grid-template-rows:clamp(196px,38dvh,480px) auto}
 .ow-stage .ow-reveal{display:inline-flex;position:absolute;top:8px;right:8px;z-index:1;background:var(--glass);min-height:36px}
 .ow-stage .ow-reveal[aria-expanded=false]~.av-bar{display:none}
 .ow-stage .ow-reveal[aria-expanded=true]{border-color:var(--accent-line);color:var(--accent-text)}
 .ow-stage .av-bar{padding:9px 12px;gap:6px 10px}
 .ow-stage .av-bar .cp{top:auto;bottom:calc(100% + 10px)}
 .ow-stage .av-zoom{gap:4px;flex-wrap:wrap}
 .ow-controls{padding:8px 12px;gap:5px}
 .ow-controls input[type=range]{flex-basis:100%;order:1}
 .ow-controls .bn-poses{display:none}
 .ow-rate{display:none}
 .ow-controls .ow-onion span{display:none}
 .ow-controls .rk-clip button{width:70px;padding:0 6px}
 .ow-controls select{padding:0 3px}
 .ow-stage .bn-3d{position:relative;height:max(380px,55dvh)}
 .ow-ask{position:sticky;bottom:0;padding:8px 12px;z-index:4;gap:4px}
 .ow-scope select{max-width:min(45vw,220px);height:34px}
 .ow-scope{width:100%;justify-content:space-between;flex-wrap:nowrap}
 .ow-scope select{max-width:100%;width:min(52vw,220px)}
 .ow-impact{min-height:34px;gap:4px;flex:none}
 .ow-impact span,.ow-impact svg:first-child{display:none}
 .ow-detail:has(.ow-style-check[open]) .ow-ask{position:static}
 .ow-compose textarea{font-size:16px;max-height:90px}
 .ow-ask .btn-primary{padding:0 10px}
 .ow-gallery{grid-template-columns:repeat(auto-fill,minmax(min(100%,150px),1fr));gap:10px}
}
@media(max-width:380px){
 .ow-ask .btn-primary span{display:none}
 .ow-controls .rk-clip button{font-size:0;width:32px;gap:0}
 .ow-controls{gap:2px;padding-inline:4px}
 .ow-controls .ow-onion{padding:0 6px}
 .ow-scope{flex-wrap:wrap}
}
@media(max-width:760px) and (max-height:700px){
 .ow-detail:has(.v3d-character) .ow-ask{position:static}
 .ow-stage .bn-3d:has(.v3d-character){height:max(340px,55dvh)}
}
`;
