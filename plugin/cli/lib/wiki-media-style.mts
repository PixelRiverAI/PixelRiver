// The wiki viewer's media styles (./wiki-media.page.mjs draws the DOM they dress): figures and their grounds, galleries
// and contact sheets, the asset hero, sound rows, playlists, the sound board and the dock, videos, models, fonts, chips,
// evidence, missing files, the Wall and Look closer. Kit tokens only; night surfaces re-declare the dark tokens (NIGHT).
// Home (./home-page.mts) puts them in its page after the shell's (./wiki-view-style.mts).
import { NIGHT } from './note-kit.mts';
import { CHECKER, TOKENS } from './ui-kit.mts';

/**
 * The checker of the page's grounds in the light theme, in its mid tones (the line and strong line tokens): a white
 * effect sprite and a black one both read on it, where the theme's own pale checker hides white ones. Look closer is
 * night, and keeps the night checker. `root` names the light theme (by the system's setting, or forced).
 */
const CHECKER_MID = (size: number) => CHECKER(size).replaceAll('--check-a', '--line').replaceAll('--check-b', '--line-strong');
const LIGHT_CHECKS = (root: string) => `${root} .wk[data-ground="check"] .wk-ground:not(.wk-lt *){${CHECKER_MID(16)}}${root} .wk-gsw.g-check:not(.wk-lt *){${CHECKER_MID(6)}}`;

export const WIKI_MEDIA_CSS = `<style>
:where(.wk-inpic,.wk-ctbtn,.wk-jtile,.wk-mcard,.wk-fidx,.wk-play,.wk-trkask,.wk-pad,.wk-dbtn,.wk-dmini,.wk-dq,.wk-vbtn,.wk-vplay,.wk-chip,.wk-ref,.wk-missing,.wk-hthumb,.wk-ltth),:where(.wk) :where(.seg-btn,.tb,.tbtn,.linkbtn){margin:0;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:inherit;cursor:pointer}
.wk-player{display:none}
.wk-dockslot:not(:has(.wk-dock)){display:none}
.wk-img{display:block;max-width:100%;height:auto;border-radius:var(--r-md);background:var(--stage)}
.wk-ground{${CHECKER(16)}}
.wk[data-ground="dark"] .wk-ground{color-scheme:dark;${NIGHT};background:var(--stage)}
.wk[data-ground="light"] .wk-ground{background:#fff}
.wk-fig{position:relative;margin:var(--sp-6) 0;min-width:0}
.wk-fig .wk-fig{margin:0}
.wk-frame{position:relative;border-radius:var(--r-lg);overflow:hidden;isolation:isolate}
.wk-fig.photo .wk-frame{background:var(--surface-1);box-shadow:0 0 0 1px var(--line-soft),var(--shadow-sm);cursor:zoom-in}
.wk-fig.px .wk-frame,.wk-fig.clear .wk-frame{display:flex;align-items:center;justify-content:center;padding:var(--sp-5);box-shadow:0 0 0 1px var(--line-soft);cursor:zoom-in}
.wk-fig.clear .wk-frame{padding:0}
.wk-fig.px .wk-frame:not(.wk-ground){background:var(--surface-1)}
.wk-pic{position:relative;flex:none;max-width:100%;margin:0 auto}
.wk-pic .wk-img{width:100%;height:100%;max-width:none;border-radius:0;background:none;opacity:0;transition:opacity .28s var(--ease)}
.wk-pic .wk-img.in{opacity:1}
.wk-pic.is-free{width:auto}
.wk-pic.is-free .wk-img{height:auto;max-width:100%}
.wk-img.px{image-rendering:pixelated}
.wk-pic.is-down .wk-img{image-rendering:auto}
.wk-scale{position:absolute;left:var(--sp-2);bottom:var(--sp-2);display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:var(--r-pill);background:var(--tag);color:#fff;font:600 var(--fs-micro)/1 var(--font-code);letter-spacing:.02em;pointer-events:none}
.wk-scale[hidden]{display:none}
.wk-figtb{position:absolute;top:var(--sp-2);right:var(--sp-2);z-index:3;display:flex;gap:2px;padding:3px;border-radius:var(--r-lg);border:1px solid var(--line);background:var(--glass);color:var(--text);box-shadow:var(--shadow-md);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);opacity:0;transform:translateY(-3px);pointer-events:none;transition:opacity var(--t-fast) var(--ease),transform var(--t-fast) var(--ease)}
.wk-figtb .tb{height:30px;padding:0 8px;font-size:var(--fs-small)}
.wk-fig:hover>.wk-figtb{opacity:1;transform:none;pointer-events:auto;transition-delay:.35s}
.wk-fig:focus-within>.wk-figtb{opacity:1;transform:none;pointer-events:auto;transition-delay:0s}
.wk-tiletb{top:4px;right:4px;padding:2px}
.wk-tiletb .tb{width:28px;height:28px;padding:0;justify-content:center}
.wk-tiletb .wk-tbl{display:none}
.wk-ctile:hover>.wk-tiletb,.wk-jcell:hover>.wk-tiletb{opacity:1;transform:none;pointer-events:auto;transition-delay:.35s}
.wk-figtb:has(>.tb.is-busy){opacity:1;transform:none;pointer-events:auto;transition-delay:0s}
.wk-figtb .tb.is-busy,.wk-trkask.is-busy{opacity:1;cursor:progress}
.wk-figtb .tb.is-busy>.ic,.wk-trkask.is-busy>.ic{opacity:.5;animation:wk-busy .7s var(--ease) infinite alternate}
@keyframes wk-busy{from{opacity:1}to{opacity:.3}}
@media (max-width:599px){.wk-figtb .tb{width:30px;padding:0;justify-content:center}.wk-figtb .wk-tbl{display:none}}
@media (hover:none),(pointer:coarse){.wk-fig{display:flow-root}.wk-fig>.wk-figtb{position:static;float:right;margin:var(--sp-1) 0 0 var(--sp-2);padding:0;border:0;background:none;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;opacity:1;transform:none;pointer-events:auto}.wk-figtb .tb{width:44px;min-width:44px;height:44px;padding:0;justify-content:center;color:var(--muted)}.wk-figtb .wk-tbl{display:none}.wk-tiletb{display:none}
.wk-fig:is(.photo,.px,.clear):not(:has(>figcaption))>.wk-figtb{position:relative;margin:-23px var(--sp-2) 0 var(--sp-2);padding:0 2px;border:1px solid var(--line);background:var(--glass);box-shadow:var(--shadow-md);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}}
.wk-fig>figcaption{margin:var(--sp-2) 0 0;color:var(--muted);font-size:var(--fs-ui);line-height:1.55;text-wrap:pretty}
.wk-caphead{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--sp-1) var(--sp-2)}
.wk-caplead{color:var(--text);font-weight:650}
.wk-capfile{max-width:100%;overflow-wrap:anywhere;font-size:var(--fs-small)}
.wk-captext{display:block;margin-top:2px}
.wk-capfacts{color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums}
.wk-capfacts:empty{display:none}
.wk-inpic{position:relative;display:inline-block;height:1.6em;margin:0 2px;vertical-align:-.45em;border-radius:var(--r-sm);box-shadow:0 0 0 1px var(--line);cursor:zoom-in;transition:box-shadow var(--t-fast) var(--ease)}
.wk-inpic:hover{box-shadow:0 0 0 1px var(--line-field)}
.wk-inpic .wk-img{width:auto;height:100%;max-width:none;border-radius:inherit}
.wk-gpics{display:flex;flex-direction:column;align-items:flex-start;gap:var(--sp-2)}
.wk-gpics>*:first-child{align-self:stretch}
.wk-gparts{display:flex;flex-direction:column;gap:var(--sp-4)}
.wk-gparts .wk-playlist,.wk-gparts .wk-board{margin:0}
.wk-contact{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:var(--sp-3) var(--sp-2)}
.wk-contact.is-big{grid-template-columns:repeat(auto-fill,minmax(128px,1fr))}
.wk-ctile{position:relative;display:flex;flex-direction:column;gap:6px;min-width:0}
.wk-ctbtn{position:relative;display:flex;align-items:center;justify-content:center;aspect-ratio:1;contain:size;overflow:hidden;padding:var(--sp-2);border-radius:var(--r-md);box-shadow:0 0 0 1px var(--line-soft);cursor:zoom-in;transition:box-shadow var(--t-fast) var(--ease),transform var(--t-fast) var(--ease)}
.wk-ctbtn:not(.wk-ground){background:var(--surface-2)}
.wk-ctbtn:hover{box-shadow:0 0 0 2px var(--surface-3);transform:translateY(-1px)}
.wk-ctbtn[aria-pressed="true"]{box-shadow:0 0 0 2px var(--accent-line),0 0 0 5px var(--accent-soft);cursor:pointer}
.wk-ctbtn .wk-img{transition:opacity .28s var(--ease)}
.wk-ctbtn .wk-pic{max-width:none}
.wk-ctbtn .wk-scale{left:3px;bottom:3px;height:16px;padding:0 5px;opacity:.85}
.wk-cname{color:var(--muted);font-size:var(--fs-small);line-height:1.3;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wk-justify{display:flex;flex-wrap:wrap;gap:8px}
.wk-jcell{position:relative;display:flex;flex:none}
.wk-jtile{position:relative;flex:none;overflow:hidden;border-radius:var(--r-md);box-shadow:0 0 0 1px var(--line-soft);cursor:zoom-in}
.wk-jtile:not(.wk-ground){background:var(--surface-2)}
.wk-jtile .wk-img{width:100%;height:100%;max-width:none;object-fit:cover;border-radius:0;background:none;opacity:0;transition:opacity .28s var(--ease),transform .6s var(--ease)}
.wk-jtile .wk-img.in{opacity:1}
.wk-jtile.is-px{display:flex;align-items:center;justify-content:center}
.wk-jtile.is-px .wk-img{flex:none;object-fit:fill}
.wk-jtile.is-down .wk-img{image-rendering:auto}
.wk-jtile.is-small{display:flex;align-items:center;justify-content:center}
.wk-jtile.is-small .wk-img{flex:none;object-fit:fill}
.wk-jtile .wk-scale{left:4px;bottom:4px;height:16px;padding:0 5px;opacity:.85}
@media (hover:hover){.wk-jtile:not(.is-px):not(.is-small):hover .wk-img{transform:scale(1.025)}}
.wk-showall{margin-top:var(--sp-1)}
.wk-gcount{display:flex;align-items:center;gap:var(--sp-2)}
.wk-mcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(10rem,100%),1fr));gap:var(--sp-3)}
.wk-mcard{display:flex;flex-direction:column;gap:4px;min-width:0;padding:var(--sp-2);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:0 0 0 1px var(--line-soft);text-align:left;transition:box-shadow var(--t-fast) var(--ease),transform var(--t-fast) var(--ease)}
.wk-mcard:hover{box-shadow:0 0 0 1px var(--line-strong),var(--shadow-md);transform:translateY(-2px)}
.wk-mcthumb{display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;aspect-ratio:4/3;margin-bottom:4px;overflow:hidden;border-radius:var(--r-md);background:var(--surface-2);color:var(--faint)}
.wk-mcthumb>canvas,.wk-mcthumb>img{display:block;max-width:100%;max-height:100%;min-width:0;min-height:0}
.wk-mcthumb:has(>.wk-mstill),.wk-hthumb:has(>.wk-mstill){color-scheme:dark;${NIGHT};background-color:var(--surface-2);background-image:radial-gradient(circle at 25% 15%,var(--wash-a),transparent 60%),radial-gradient(circle at 85% 90%,var(--wash-b),transparent 60%);color:var(--faint)}
.wk-mcname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;font-size:var(--fs-ui)}
.wk-mcfacts{color:var(--muted);font-size:var(--fs-small)}
ul.wk-files{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px var(--sp-4);margin:var(--sp-3) 0 var(--sp-4);padding:var(--sp-2);list-style:none;border:1px solid var(--line-soft);border-radius:var(--r-lg)}
ul.wk-files>li{margin:0;padding:0}
.wk-files>li::before{content:none}
.wk-fidx{display:grid;grid-template-columns:20px minmax(0,1fr) auto;align-items:center;gap:var(--sp-2);width:100%;min-height:36px;padding:4px var(--sp-2);border-radius:var(--r-md);color:var(--text);transition:background var(--t-fast) var(--ease)}
.wk-fidx:hover{background:var(--hover)}
.wk-fidx>.ic{color:var(--faint)}
.wk-fname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-ui);font-weight:600}
.wk-ffacts{color:var(--muted);font:500 var(--fs-small)/1 var(--font-code);white-space:nowrap;font-variant-numeric:tabular-nums}
.wk-flash{animation:wk-flash 1.4s var(--ease)}
@keyframes wk-flash{0%,35%{box-shadow:0 0 0 3px var(--accent-line),0 0 0 9px var(--accent-soft)}}
.wk-eq{display:inline-flex;align-items:flex-end;gap:2px;flex:none;width:14px;height:12px}
.wk-eq i{flex:1;height:100%;background:var(--live);transform-origin:bottom;transform:scaleY(.35)}
.is-playing .wk-eq i{animation:wk-eq .9s ease-in-out infinite alternate}
.is-playing .wk-eq i:nth-child(2){animation-duration:.7s;animation-delay:-.3s}
.is-playing .wk-eq i:nth-child(3){animation-duration:1.1s;animation-delay:-.6s}
@keyframes wk-eq{from{transform:scaleY(.3)}to{transform:scaleY(1)}}
.wk-track{position:relative;display:grid;grid-template-columns:44px minmax(7rem,1fr) minmax(6rem,1.5fr) 3.2rem 32px 32px;align-items:center;gap:var(--sp-3);min-height:52px;padding:4px var(--sp-2) 4px 4px;border-radius:var(--r-md);transition:background var(--t-fast) var(--ease)}
.wk-track:hover{background:var(--hover)}
.wk-track.is-cur{background:linear-gradient(90deg,var(--accent-soft),transparent 80%)}
.wk-play{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line-strong);color:var(--text);transition:background var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease),transform var(--t-press) var(--ease)}
.wk-play:hover{box-shadow:inset 0 0 0 1px var(--line-field)}
.wk-play:active{transform:scale(.94)}
.wk-track.is-cur .wk-play{background:var(--accent);color:var(--accent-ink);box-shadow:var(--glow-violet)}
.wk-tname{display:flex;align-items:center;gap:var(--sp-2);min-width:0}
.wk-tn{flex:none;min-width:1.4em;color:var(--faint);font:600 var(--fs-small)/1 var(--font-code);text-align:right;font-variant-numeric:tabular-nums}
.wk-tname .wk-eq{display:none}
.wk-track.is-cur .wk-tname .wk-eq{display:inline-flex}
.wk-track.is-cur .wk-tn{display:none}
.wk-tt{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text);font-weight:600;font-size:var(--fs-ui)}
.wk-wave{position:relative;height:28px;cursor:pointer;touch-action:none}
.wk-wavec{display:block;width:100%;height:100%}
.wk-track:has(.wk-wave input:focus-visible){background:var(--hover)}
.wk-wave:has(input:focus-visible){outline:2px solid var(--focus);outline-offset:3px;border-radius:var(--r-sm)}
.wk-dur{color:var(--muted);font:500 var(--fs-small)/1 var(--font-code);text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.wk-trkask{display:grid;place-items:center;width:32px;height:32px;border-radius:var(--r-md);color:var(--faint);opacity:0;transition:opacity var(--t-fast) var(--ease),color var(--t-fast) var(--ease),background var(--t-fast) var(--ease)}
.wk-track:hover .wk-trkask,.wk-trkask:focus-visible{opacity:1}
.wk-trkask:hover{background:var(--hover);color:var(--text)}
.wk-trklook{cursor:zoom-in;opacity:1;color:var(--muted)}
.wk-sound{margin:var(--sp-5) 0}
.wk-track.is-solo{padding:var(--sp-2) var(--sp-3) var(--sp-2) var(--sp-2);border:1px solid var(--line-soft);border-radius:var(--r-lg);background:var(--surface-1)}
.wk-track.is-solo .wk-wave{height:40px}
.wk-playlist{margin:var(--sp-5) 0;padding:var(--sp-2);border:1px solid var(--line-soft);border-radius:var(--r-lg);background:var(--surface-1)}
.wk-plhead{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-3);margin:0 0 var(--sp-1);padding:var(--sp-1) var(--sp-1) var(--sp-2);border-bottom:1px solid var(--line-soft)}
.wk-plmeta{color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums}
p.wk-plmore{margin:var(--sp-2) var(--sp-2) var(--sp-1);color:var(--muted);font-size:var(--fs-small)}
.wk-board{margin:var(--sp-5) 0;padding:var(--sp-3);border:1px solid var(--line-soft);border-radius:var(--r-lg);background:var(--surface-1)}
.wk-bhead{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--sp-1) var(--sp-3);margin:0 0 var(--sp-3)}
.wk-bnote{color:var(--muted);font-size:var(--fs-small)}
/* Leave room on the waveform for a numbered pin and a "+N" beside the corner control. */
.wk-pads{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,144px),1fr));gap:var(--sp-2)}
.wk-padcell{position:relative;min-width:0}
.wk-pad{position:relative;display:flex;flex-direction:column;justify-content:space-between;gap:4px;width:100%;height:64px;padding:8px 10px;overflow:hidden;border-radius:var(--r-md);background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line);text-align:left;transition:box-shadow var(--t-fast) var(--ease),transform var(--t-press) var(--ease)}
.wk-padlook{position:absolute;right:4px;bottom:4px;z-index:1;display:grid;place-items:center;width:28px;height:28px;margin:0;padding:0;border:1px solid var(--line);border-radius:var(--r-md);background:var(--glass);color:var(--text);font:inherit;cursor:zoom-in;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.wk-padlook:hover{border-color:var(--line-field)}
.wk-pad:hover{box-shadow:inset 0 0 0 1px var(--line-field)}
.wk-pad:active{transform:scale(.97)}
.wk-pad.is-hit{animation:wk-hit .6s var(--ease)}
@keyframes wk-hit{from{background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent-line)}}
.wk-padname{padding-right:1.6rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-small);font-weight:600}
.wk-padwave{display:block;height:22px;margin-right:26px}
.wk-pad .kbd{position:absolute;top:6px;right:6px}
.wk-dock{position:relative;display:flex;flex-direction:column;justify-content:center;min-width:0;color:var(--text);animation:wk-dockin var(--t-base) var(--ease-pop)}
@keyframes wk-dockin{from{opacity:0;transform:translateY(12px)}}
.wk-din{display:flex;align-items:center;gap:var(--sp-2);min-width:0}
.wk-din>.wk-eq{flex:none}
.wk-dtext{flex:1 1 auto;display:flex;flex-direction:column;gap:1px;min-width:0}
.wk-dtitle{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-ui);font-weight:650}
.wk-dsub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:var(--fs-small)}
.wk-dfrom{color:var(--link);text-decoration:none}
.wk-dfrom:hover{text-decoration:underline}
.wk-dnote{color:var(--edt);font-size:var(--fs-small);font-weight:600}
.wk-dctl{display:flex;flex-wrap:wrap;align-items:center;gap:2px;flex:none;min-width:0;max-width:100%}
.wk-dock.is-vpaused .wk-dplay,.wk-dock.is-side.is-vpaused .wk-dprev,.wk-dock.is-side.is-vpaused .wk-dnext{display:none}
.wk-dock.is-side.is-vpaused .wk-dresume{margin-right:auto}
.wk-dbtn{display:grid;place-items:center;width:32px;height:32px;border-radius:var(--r-md);color:var(--muted);transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.wk-dbtn:hover:not(:disabled){background:var(--hover);color:var(--text)}
.wk-dbtn:disabled{opacity:.4;cursor:default}
.wk-dplay{width:36px;height:36px;border-radius:50%;background:var(--accent);color:var(--accent-ink)}
.wk-dplay:hover:not(:disabled){background:var(--accent-hover);color:var(--accent-ink)}
.wk-dresume{flex:none}
.wk-dnote[hidden],.wk-dresume[hidden],.wk-dsub[hidden],.wk-dmenu[hidden],.wk-dmenu [hidden]{display:none}
.wk-dprog{position:absolute;left:0;right:0;bottom:0;height:2px;overflow:hidden;background:var(--line-soft)}
.wk-dprog i{display:block;height:100%;background:var(--accent-text);transform:scaleX(0);transform-origin:left}
.wk-dmenu{position:absolute;left:0;bottom:calc(100% + var(--sp-2));z-index:8;display:flex;flex-direction:column;gap:var(--sp-2);width:max(100%,16rem);padding:var(--sp-3);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-lg);animation:lpop var(--t-fast) var(--ease)}
.wk-dmenu .eyebrow{margin:0}
ol.wk-dqueue{max-height:14rem;margin:0;padding:0;overflow:auto;list-style:none}
.wk-dq{display:flex;align-items:center;gap:var(--sp-2);width:100%;min-height:32px;padding:4px 8px;border-radius:var(--r-sm);font-size:var(--fs-ui)}
.wk-dq:hover{background:var(--hover)}
.wk-dq.is-cur{background:var(--accent-soft);font-weight:600}
.wk-dqname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wk-dq .wk-dur{margin-left:auto}
.wk-dcur{padding-bottom:var(--sp-2);border-bottom:1px solid var(--line-soft)}
.wk-drep{align-self:flex-start}
.wk-dvolrow{display:flex;align-items:center;gap:var(--sp-2);color:var(--muted);font-size:var(--fs-small)}
.wk-dvol{flex:1 1 auto;min-width:0;accent-color:var(--accent)}
.wk-dmini{display:none}
.wk-dock.is-side{margin:0 0 var(--sp-3);min-height:64px;padding:var(--sp-2) var(--sp-2) var(--sp-3) var(--sp-3);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-md);overflow:visible}
.wk-dock.is-side:not(.is-mini){margin-right:var(--sp-3)}
.wk-dock.is-side .wk-din{flex-wrap:wrap;row-gap:var(--sp-1)}
.wk-dock.is-side .wk-dtext{flex-basis:calc(100% - 26px)}
.wk-dock.is-side .wk-dctl{flex-basis:100%;justify-content:space-between}
.wk-dock.is-side .wk-dprog{left:var(--sp-3);right:var(--sp-3);bottom:6px;border-radius:var(--r-pill)}
.wk-dock.is-mini{min-height:0;padding:0;border:0;background:none;box-shadow:none;align-items:center}
.wk-dock.is-mini .wk-din,.wk-dock.is-mini .wk-dprog{display:none}
.wk-dock.is-mini .wk-dmini{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line-strong)}
.wk-dock.is-mini.is-playing .wk-dmini{box-shadow:inset 0 0 0 1px var(--accent-line),var(--glow-violet)}
.wk-dock.is-mini.is-pop .wk-din{position:fixed;left:calc(56px + var(--sp-3));bottom:var(--sp-4);z-index:9;display:flex;flex-wrap:wrap;width:20rem;padding:var(--sp-3);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-lg);animation:lpop var(--t-fast) var(--ease)}
.wk-dock.is-mini.is-pop .wk-dmenu{position:fixed;left:calc(56px + var(--sp-3));bottom:calc(var(--sp-4) + 7rem);width:20rem}
.wk-dock:not(.is-side){height:56px;padding:0 var(--sp-4);border-top:1px solid var(--line);background:var(--glass);box-shadow:var(--shadow-md);-webkit-backdrop-filter:blur(14px) saturate(1.2);backdrop-filter:blur(14px) saturate(1.2)}
.wk-dock:not(.is-side) .wk-din{max-width:var(--page-w);width:100%;margin:0 auto}
.wk-dock:not(.is-side) .wk-dprog{top:0;bottom:auto}
.wk-dock:not(.is-side) .wk-dmenu{left:auto;right:var(--sp-3);width:min(20rem,calc(100vw - 2 * var(--sp-3)))}
@media (max-width:599px){.wk-dock:not(.is-side){height:48px;padding:0 var(--sp-2) 0 var(--sp-3)}.wk-dock:not(.is-side) .wk-dprev,.wk-dock:not(.is-side) .wk-dnext{display:none}.wk-dbtn{width:44px;height:44px}.wk-dplay{width:40px;height:40px}}
.wk-vbox{position:relative;max-width:100%;background:var(--surface-2);box-shadow:0 0 0 1px var(--line-soft)}
.wk-vid{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:contain;background:#000;cursor:pointer}
.wk-vplay{position:absolute;left:50%;top:50%;z-index:2;display:grid;place-items:center;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;background:var(--glass);color:var(--text);box-shadow:0 0 0 1px var(--line),var(--shadow-md);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);transition:transform var(--t-fast) var(--ease-pop),opacity var(--t-base) var(--ease)}
.wk-vplay:hover{transform:scale(1.07)}
.wk-vplay .ic{margin-left:3px}
.wk-vbox.is-on .wk-vplay{opacity:0;visibility:hidden;pointer-events:none}
.wk-vbox:not(.is-on) .wk-vbar{visibility:hidden}
.wk-vbox.is-on+.wk-figtb .wk-tblook{display:none}
.wk-vbar{position:absolute;left:var(--sp-2);right:var(--sp-2);bottom:var(--sp-2);z-index:2;display:flex;align-items:center;gap:var(--sp-2);height:40px;padding:0 var(--sp-2);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--glass);color:var(--text);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);opacity:0;transform:translateY(4px);pointer-events:none;transition:opacity var(--t-fast) var(--ease),transform var(--t-fast) var(--ease)}
.wk-vbox.is-on:hover .wk-vbar,.wk-vbox.is-on:focus-within .wk-vbar,.wk-vbox.is-on:not(.is-playing) .wk-vbar{opacity:1;transform:none;pointer-events:auto}
.wk-vbtn{display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:var(--r-md)}
.wk-vbtn:hover{background:var(--hover)}
.wk-vbtn[aria-pressed="true"]{background:var(--accent-soft);color:var(--accent-text)}
.wk-vscrub{flex:1 1 auto;min-width:3rem;accent-color:var(--accent)}
.wk-vtime{color:var(--muted);font:500 var(--fs-small)/1 var(--font-code);white-space:nowrap;font-variant-numeric:tabular-nums}
.wk-fig.wk-model{width:100%;max-width:32rem}
.wk-hero .wk-fig.wk-model{margin-inline:auto}
.wk-mstage{color-scheme:dark;${NIGHT};position:relative;display:flex;align-items:center;justify-content:center;width:100%;aspect-ratio:4/3;background-color:var(--surface-2);background-image:radial-gradient(circle at 25% 15%,var(--wash-a),transparent 60%),radial-gradient(circle at 85% 90%,var(--wash-b),transparent 60%);box-shadow:0 0 0 1px var(--line-soft)}
.wk-mstill{display:grid;place-items:center;color:var(--faint)}
.wk-mstill img{display:block;width:auto;height:auto;max-width:100%}
.wk-mstill img.wk-msnap{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.wk-mbadge{position:absolute;left:var(--sp-3);top:var(--sp-3);display:grid;place-items:center;width:28px;height:28px;border-radius:var(--r-md);background:var(--surface-1);color:var(--muted);box-shadow:0 0 0 1px var(--line)}
.wk-mfoot{position:absolute;left:var(--sp-3);right:var(--sp-3);bottom:var(--sp-3);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--sp-2)}
.wk-mfacts{color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums}
.wk-mlive{position:absolute;inset:0;z-index:2}
.wk-model:has(>.wk-mstage.is-live)>.wk-figtb,.wk-mstage.is-live .wk-mfoot{display:none}
.wk-mctl{color-scheme:dark;${NIGHT};border:1px solid var(--line-soft);border-top:0;border-radius:0 0 var(--r-lg) var(--r-lg);background:var(--chrome);color:var(--text)}
.wk-mctl .rv-ctl-in>*,.wk-lt .rv-ctl-in>*{flex:none}
.wk-mctl .rv-ctl-in{flex-wrap:wrap;overflow:visible}
.wk-fspec{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));box-shadow:0 0 0 1px var(--line-soft)}
.wk-ftile{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;padding:var(--sp-5);opacity:0;transition:opacity .28s var(--ease)}
.wk-fspec.in .wk-ftile{opacity:1}
.wk-ftile.is-light{background:#fff;color:#000}
.wk-ftile.is-dark{color-scheme:dark;${NIGHT};background:var(--stage);color:var(--text)}
.wk-f1{font-size:2.5rem;line-height:1.1;overflow-wrap:anywhere}
.wk-f2{font-size:1.5rem;line-height:1.2;overflow-wrap:anywhere}
.wk-f3{font-size:.9375rem;line-height:1.45}
.wk-chip{position:relative;display:inline-flex;align-items:center;gap:6px;max-width:calc(100% - 2px);height:28px;margin:0 1px;padding:0 10px 0 4px;border-radius:var(--r-pill);background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line);color:var(--text);font:600 var(--fs-small)/1 var(--font-ui);vertical-align:middle;white-space:nowrap;transition:background var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.wk-chip:hover:not(:disabled){background:var(--surface-3);box-shadow:inset 0 0 0 1px var(--line-field)}
.wk-chip:disabled{opacity:.55;cursor:default}
.wk-chiplead{display:grid;place-items:center;flex:none;width:20px;height:20px;overflow:hidden;border-radius:50%;background:var(--surface-3);color:var(--muted)}
.wk-chipimg{display:block;width:20px;height:20px;object-fit:cover}
.wk-chipimg.px{image-rendering:pixelated;object-fit:contain}
.wk-chipaa{font-size:var(--fs-micro);font-weight:700}
.wk-chip .wk-eq{display:none;width:11px;height:10px}
.wk-chip.is-cur .wk-eq{display:inline-flex}
.wk-chip.is-cur .wk-chiplead>.ic{display:none}
.wk-chip.is-cur{box-shadow:inset 0 0 0 1px var(--accent-line)}
.wk-chipname{min-width:0;overflow:hidden;text-overflow:ellipsis;line-height:1.3}
.wk-chipn{color:var(--muted);font:600 var(--fs-micro)/1 var(--font-code)}
.wk-fchip[aria-expanded="true"]{box-shadow:inset 0 0 0 1px var(--accent-line);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-2)}
/* on touch every target in running text reaches 48 px tall, and the line that holds one is that tall (its margins), so
   the reach of one never covers a neighbour on the line above or below */
@media (pointer:coarse){.wk-chip::after,.wk-ref.has-media::after{content:"";position:absolute;inset:-10px -2px}.wk-ref.has-media::after{inset:-12px -2px}.wk-inpic::after{content:"";position:absolute;left:50%;top:50%;width:max(100%,var(--h-touch));height:calc(var(--h-touch) + 4px);transform:translate(-50%,-50%)}
.wk-chip{margin-block:10px}.wk-ref.has-media,.wk-missing.is-inline{margin-block:12px}.wk-inpic{margin-block:calc((var(--h-touch) + 4px - 1.6em) / 2)}}
.wk-folderpanel{margin:var(--sp-3) 0 var(--sp-5);animation:wk-open var(--t-base) var(--ease)}
@keyframes wk-open{from{opacity:0;transform:translateY(-4px)}}
.wk-folderpanel>.wk-gallery{margin-top:0;margin-bottom:0}
.wk-ref{position:relative;display:inline-flex;align-items:center;gap:5px;max-width:100%;height:24px;margin:0 1px;padding:0 9px 0 7px;border-radius:var(--r-pill);font:500 var(--fs-small)/1 var(--font-ui);vertical-align:middle;white-space:nowrap}
.wk-refw{font-weight:650}
.wk-refn{min-width:0;overflow:hidden;text-overflow:ellipsis;line-height:1.3}
.wk-refw+.wk-refn::before{content:"·";margin-right:5px;opacity:.6}
.wk-ref.has-media{background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line);color:var(--text);cursor:zoom-in;transition:background var(--t-fast) var(--ease)}
.wk-ref.has-media:hover{background:var(--surface-3)}
.wk-ref.is-ok{box-shadow:inset 0 0 0 1px var(--line);color:var(--muted)}
.wk-ref.is-ok>.ic{color:var(--acc)}
.wk-ref.is-gone{border:1px dashed var(--line-strong);color:var(--faint)}
.wk-refgone{flex:none;color:var(--muted)}
.wk-refgone::before{content:"·";margin-right:5px;opacity:.6}
.wk-missing{display:flex;align-items:center;justify-content:center;width:100%;aspect-ratio:16/9;max-height:14rem;margin:var(--sp-5) 0;border:1.5px dashed var(--line-strong);border-radius:var(--r-lg);background:linear-gradient(var(--surface-1),var(--surface-1)) padding-box;color:var(--muted);cursor:default}
.wk-fig>.wk-missing,.wk-hero .wk-missing{margin:0}
.wk-missin{display:flex;flex-direction:column;align-items:center;gap:var(--sp-2);padding:var(--sp-4);text-align:center}
.wk-missin>.ic{color:var(--faint)}
.wk-missname{max-width:100%;overflow-wrap:anywhere}
.wk-misswhy{max-width:36rem;color:var(--muted);font-size:var(--fs-ui);line-height:1.5}
.wk-missthere{overflow-wrap:anywhere;font-size:var(--fs-small)}
.wk-missacts{display:flex;flex-wrap:wrap;justify-content:center;gap:var(--sp-2)}
.wk-missing.is-moved:not(.is-inline){aspect-ratio:auto;max-height:none;min-height:14rem}
.wk-missing.is-inline{display:inline-flex;gap:5px;width:auto;height:24px;aspect-ratio:auto;max-height:none;margin:0 1px;padding:0 9px 0 7px;border-width:1px;border-radius:var(--r-pill);background:none;color:var(--faint);font:500 var(--fs-small)/1 var(--font-ui);vertical-align:middle;white-space:nowrap;cursor:pointer}
.wk-missing.is-inline{position:relative;max-width:calc(100% - 2px);min-width:0}
.wk-missing.is-inline>span{min-width:0;overflow:hidden;text-overflow:ellipsis;line-height:1.3}
.wk-missing.is-inline>.wk-missn{color:var(--muted)}
.wk-missing.is-inline>.wk-misswrong{flex:none;overflow:visible;color:var(--muted)}
.wk-misswrong::before{content:"·";margin-right:5px;opacity:.6}
.wk-missing.is-inline>.ic{flex:none}
.wk-missing.is-inline:hover{color:var(--text);border-color:var(--line-field)}
.wk-glue{white-space:nowrap}
.wk-glue>.wk-missing.is-inline,.wk-glue>.wk-chip,.wk-glue>.wk-ref{max-width:calc(100% - 1.5em)}
.wk-figmiss .wk-missing{margin:0}
.wk-chero{margin:0}
.wk-hero{margin:var(--sp-5) 0 var(--sp-6);overflow:clip;border:1px solid var(--line-soft);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-sm)}
.wk-hhead{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-3);padding:var(--sp-3) var(--sp-4)}
.wk-hhead .eyebrow{margin:0}
.wk-hhead .seg{max-width:100%;overflow-x:auto;scrollbar-width:none}
.wk-hcount{color:var(--muted);font-size:var(--fs-ui);font-variant-numeric:tabular-nums}
.wk-hstage{container-type:inline-size;padding:var(--sp-4)}
.wk-hstage .wk-playlist,.wk-hstage .wk-board{margin:0;padding:0;border:0;background:none}
.wk-hsprites{display:grid;grid-template-columns:minmax(0,1fr) minmax(15rem,21rem);align-items:start;gap:var(--sp-5)}
.wk-hsel{position:sticky;top:calc(var(--top-h) + var(--sp-4));display:flex;flex-direction:column;gap:var(--sp-3);min-width:0}
.wk-hsel .wk-fig{margin:0}
.wk-hbig .wk-frame{min-height:12rem}
.wk-hfacts{margin:0;color:var(--muted);font-size:var(--fs-ui);font-variant-numeric:tabular-nums}
.wk-hfacts b{color:var(--text);font-weight:650}
.wk-hacts{display:flex;flex-wrap:wrap;gap:var(--sp-2)}
.wk-hlead{margin:0}
.wk-fig.wk-hpic>.wk-frame{display:flex;align-items:center;justify-content:center;padding:var(--sp-4)}
.wk-fig.wk-hpic .wk-pic{margin:0}
.wk-hfilm{display:flex;gap:var(--sp-2);margin:var(--sp-3) 0 0;padding:3px;overflow-x:auto;scrollbar-width:thin}
.wk-hthumb{flex:none;display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;width:88px;height:64px;padding:4px;overflow:hidden;border-radius:var(--r-md);box-shadow:0 0 0 1px var(--line-soft);opacity:.78;transition:opacity var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.wk-hthumb:not(.wk-ground){background:var(--surface-2)}
.wk-hthumb>*{max-width:100%;max-height:100%;min-width:0;min-height:0}
.wk-hthumb .wk-mstill,.wk-ltthin .wk-mstill{width:100%;height:100%;overflow:hidden;grid-template:minmax(0,1fr)/minmax(0,1fr)}
.wk-hthumb .wk-mstill img,.wk-ltthin .wk-mstill img{width:100%;height:100%;min-width:0;min-height:0;object-fit:contain}
.wk-hthumb:hover{opacity:1}
.wk-hthumb[aria-pressed="true"]{opacity:1;box-shadow:0 0 0 2px var(--accent-line)}
.wk-thimg{display:block;width:100%;height:100%;min-width:0;min-height:0;contain:size;object-fit:contain}
.wk-thimg.px{image-rendering:pixelated}
.wk-thaa{font-size:1.6rem;line-height:1;color:var(--text)}
.wk-thsound{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:100%;height:100%;padding:6px}
.wk-thwave{display:block;flex:1 1 0;width:100%;min-height:6px;max-height:28px}
.wk-thname{max-width:100%;overflow:hidden;color:var(--text);font:600 var(--fs-micro)/1.2 var(--font-ui);text-overflow:ellipsis;white-space:nowrap}
.wk-thdur{color:var(--muted);font:600 var(--fs-micro)/1 var(--font-code)}
.wk-thdur:empty{display:none}
.wk-gseg .seg-btn{gap:6px}
.wk-gsw{display:inline-block;flex:none;width:10px;height:10px;border-radius:var(--r-sm);box-shadow:inset 0 0 0 1px var(--line-strong)}
.wk-gsw.g-check{${CHECKER(6)}}
.wk-gsw.g-dark{color-scheme:dark;${NIGHT};background:var(--stage)}
.wk-gsw.g-light{background:#fff}
@media (prefers-color-scheme:light){${LIGHT_CHECKS(':root:not([data-theme="dark"])')}}
${LIGHT_CHECKS(':root[data-theme="light"]')}
.wk-wall{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(260px,100%),1fr));gap:var(--sp-5);margin:var(--sp-5) 0 0}
.wk-wcard{--i:0;position:relative;display:flex;flex-direction:column;min-width:0;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);color:var(--text);text-decoration:none;animation:wk-wallin .5s var(--ease) backwards;animation-delay:calc(var(--i) * 45ms);transition:border-color var(--t-base) var(--ease),box-shadow var(--t-base) var(--ease),transform var(--t-base) var(--ease)}
@keyframes wk-wallin{from{opacity:0;transform:translateY(14px) scale(.985)}}
@media (hover:hover){.wk-wcard:hover{border-color:var(--line-strong);box-shadow:var(--shadow-md);transform:translateY(-2px)}.wk-wcard:hover .wk-wart{transform:scale(1.025)}}
.wk-wcover{position:relative;display:block;aspect-ratio:16/9;overflow:hidden;border-radius:var(--r-lg) var(--r-lg) 0 0;background-color:var(--surface-2);background-image:radial-gradient(120% 90% at 30% 20%,var(--wash-a),transparent 60%),radial-gradient(90% 80% at 85% 90%,var(--wash-b),transparent 60%)}
.wk-wph{position:absolute;inset:0;display:grid;place-items:center;color:var(--faint)}
.wk-wart{position:absolute;inset:0;opacity:0;transition:opacity var(--t-base) var(--ease),transform .6s var(--ease)}
.wk-wart.in{opacity:1}
.wk-wcover:has(>.wk-wart.in)>.wk-wph{visibility:hidden}
.wk-wcol{display:grid;grid-template-columns:1fr;gap:2px}
.wk-wcol.n2{grid-template-columns:1fr 1fr}
.wk-wcol.n3,.wk-wcol.n4{grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr}
.wk-wcol.n3 .wk-wpic:first-child{grid-row:span 2}
.wk-wpic{display:block;width:100%;height:100%;min-height:0;padding:6%;object-fit:contain}
.wk-wpic.px{image-rendering:pixelated}
.wk-wpic.is-fill{padding:0;object-fit:cover}
.wk-wpic.is-framed{padding:0;background:var(--surface-1)}
.wk-wsound{display:flex;flex-direction:column;justify-content:center;gap:var(--sp-2);padding:var(--sp-3) var(--sp-4)}
.wk-wtrack{display:flex;flex-direction:column;gap:2px;min-width:0}
.wk-wwave{display:block;width:100%;height:22px}
.wk-wtname{overflow:hidden;color:var(--muted);font-size:var(--fs-micro);font-weight:600;text-overflow:ellipsis;white-space:nowrap}
.wk-wsn{display:inline-flex;align-items:center;gap:6px;color:var(--accent-text);font-size:var(--fs-small);font-weight:650}
.wk-wmodel{display:grid;place-items:center}
.wk-wfont{display:grid;place-items:center;font-size:3.5rem;line-height:1;color:var(--text)}
.wk-wbody{display:flex;flex-direction:column;gap:4px;padding:var(--sp-3) var(--sp-4) var(--sp-4)}
.wk-wtitle{font:700 var(--fs-title)/1.2 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em;overflow-wrap:anywhere}
.wk-wkind{color:var(--muted);font-size:var(--fs-small);font-weight:600}
.wk-wdesc{display:-webkit-box;overflow:hidden;color:var(--muted);font-size:var(--fs-ui);line-height:1.45;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.wk-wreq{position:absolute;top:var(--sp-2);right:var(--sp-2)}
.wk-mpeek{position:fixed;z-index:30;display:flex;flex-direction:column;width:240px;overflow:hidden;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-lg);pointer-events:none;animation:wk-open var(--t-fast) var(--ease)}
.wk-mpeekpic{display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;height:180px;padding:var(--sp-2)}
.wk-mpeek .wk-img{width:auto;height:auto;max-width:100%;max-height:100%;border-radius:0;background:none}
.wk-mpeekpic:not(.wk-ground) .wk-img{box-shadow:0 0 0 1px var(--line-soft)}
.wk-mpeekcap{padding:6px var(--sp-3) 8px;overflow:hidden;color:var(--muted);font-size:var(--fs-small);text-overflow:ellipsis;white-space:nowrap}
.wk-mpeekcap b{color:var(--text);font-weight:600}
.wk-marks{position:absolute;inset:0;z-index:1;pointer-events:none}
.wk-markbox{position:absolute;border:1.5px dashed var(--accent-text);border-radius:var(--r-sm);background:var(--accent-soft)}
.wk-markn{position:absolute;display:grid;place-items:center;min-width:20px;height:20px;margin:-10px 0 0 -10px;padding:0 5px;border-radius:var(--r-pill);background:var(--accent);color:var(--accent-ink);font:700 var(--fs-micro)/1 var(--font-ui);box-shadow:var(--shadow-sm);opacity:.92}
.wk-fades{--fa:0px;--fb:0px;--fd:to right}
.wk-fades.wk-fade-v{--fd:to bottom}
.wk-fades.wk-more-s{--fa:40px}
.wk-fades.wk-more-e{--fb:40px}
.wk-ltstrip.wk-fade-v.wk-more-s{--fa:0px}
.wk-fades:is(.wk-more-s,.wk-more-e){-webkit-mask-image:linear-gradient(var(--fd),rgba(0,0,0,.08),#000 var(--fa),#000 calc(100% - var(--fb)),rgba(0,0,0,.08));mask-image:linear-gradient(var(--fd),rgba(0,0,0,.08),#000 var(--fa),#000 calc(100% - var(--fb)),rgba(0,0,0,.08))}
.wk-offstage{position:fixed;left:-12000px;top:0;width:960px;height:540px;opacity:0;pointer-events:none}
html:has(.wk>.wk-overlay>.wk-lt),html:has(.wk>.snap:not([hidden])){overflow:hidden;scrollbar-gutter:stable}
html:has(.wk>.wk-overlay>.wk-lt){background-color:${TOKENS.dark.bg}}
.wk-lt{position:fixed;inset:0;z-index:40;overscroll-behavior:contain;grid-template-rows:var(--top-h) auto minmax(0,1fr) var(--act-h);color-scheme:dark;${NIGHT};background:var(--bg);color:var(--text);font-size:var(--fs-ui);line-height:1.45;animation:wk-ltin var(--t-base) var(--ease)}
@keyframes wk-ltin{from{opacity:0}}
.wk-lt:focus{outline:none}
.wk-lt.no-strip{--strip-w:0px}
.wk-lt.no-strip .wk-ltstrip{display:none}
.wk-lt.no-tools{--tools-h:0px}
.wk-lt.no-tools .wk-lttools{display:none}
.wk-lttop .shell-id{gap:var(--sp-2)}
.wk-ltback{flex:none;gap:6px}
.wk-ltkind{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:var(--r-md);background:var(--bar-fill);color:var(--bar-text)}
.wk-ltname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--bar-strong);font:700 var(--fs-read)/1.2 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
.wk-ltcount{flex:none;color:var(--bar-text);font-size:var(--fs-small);font-variant-numeric:tabular-nums;white-space:nowrap}
.wk-ltnav{display:flex;gap:2px}
.wk-lttop .btn-ghost:disabled{opacity:.35}
.wk-lt .seg-btn:disabled{opacity:.4;cursor:default}
.wk-lt:has(.wk-ltwith:not([hidden])) .wk-lthint{display:none}
.wk-ltstrip{padding:0 var(--sp-3) var(--sp-4)}
.wk-ltsec{position:sticky;top:0;z-index:2;margin:0 calc(-1 * var(--sp-3));padding:var(--sp-3) var(--sp-3) var(--sp-2);overflow:hidden;background:var(--chrome);box-shadow:0 1px 0 var(--line-soft);text-overflow:ellipsis;white-space:nowrap}
.wk-ltth{display:block;width:100%;margin:var(--sp-2) 0 0;overflow:hidden;border-radius:var(--r-md);box-shadow:0 0 0 1px var(--pane-line);opacity:.72;transition:opacity var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.wk-ltth:hover{opacity:1}
.wk-ltth[aria-current="true"]{opacity:1;box-shadow:0 0 0 2px var(--accent-line),0 0 0 5px var(--accent-soft)}
.wk-ltthin{display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;aspect-ratio:16/10;padding:4px;overflow:hidden;background-color:var(--well);color:var(--muted)}
.wk-ltthin>canvas,.wk-ltthin>.wk-mstill,.wk-ltthin>.wk-thsound{max-width:100%;max-height:100%;min-width:0;min-height:0}
.wk-lttools{min-height:var(--tools-h);gap:var(--sp-3);overflow-x:auto;scrollbar-width:none}
.wk-lttools>*{flex:none}
.wk-zseg[hidden],.wk-lt .wk-gseg[hidden]{display:none}
.wk-lt.no-lens .wk-lthint,.wk-lttools.f-hint .wk-lthint,.wk-lttools.f-with .wk-ltwith>span,.wk-lttools.f-modes .wk-mseg .lbl,.wk-lttools.f-ground .wk-gseg .lbl,.wk-lbs{display:none}
.wk-lttools.f-modes .wk-mseg .wk-lbs,.wk-lttools.f-ground .wk-gseg .wk-lbs{display:inline}
.wk-lttools.f-wrap{flex-wrap:wrap;row-gap:var(--sp-2);padding-top:var(--sp-2);padding-bottom:var(--sp-2)}
.wk-lttools.f-wrap .grow{display:none}
.wk-ltwith .rv-sel{max-width:12rem}
.wk-ltwith{display:flex;align-items:center;gap:6px;color:var(--muted)}
.wk-ltwith[hidden]{display:none}
.wk-lthint{color:var(--muted);font-size:var(--fs-small);white-space:nowrap}
.wk-lthint .kbd{margin:0 2px}
.wk-ltstage{display:flex;flex-direction:column}
.wk-ltpic{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;outline:none}
.wk-ltpic.is-zoom{overflow:auto}
.wk-ltpic.can-pan,.wk-ltpic.can-pan .wk-ltpane{cursor:grab}
.wk-ltpic.is-panning,.wk-ltpic.is-panning .wk-ltpane{cursor:grabbing;user-select:none}
.wk-ltpic[hidden],.wk-ltview[hidden],.wk-lt .rv-ctl[hidden]{display:none}
.wk-ltsizer{position:relative}
.wk-ltpane{position:absolute}
.wk-ltpane.is-flip{cursor:pointer}
.wk-ltimg{display:block;width:100%;height:100%;box-shadow:var(--shadow-md),0 0 0 1px var(--pane-line);opacity:0;user-select:none;-webkit-user-drag:none;transition:opacity var(--t-base) var(--ease)}
.wk-ltimg.in{opacity:1}
.wk-ltpane.is-clear .wk-ltimg{box-shadow:none}
.wk-ltflip{position:absolute;left:50%;bottom:var(--sp-3);z-index:3;display:flex;flex-direction:column;align-items:center;gap:6px;max-width:calc(100% - 2 * var(--sp-3));transform:translateX(-50%)}
.wk-ltflip[hidden]{display:none}
.wk-ltflip .seg{max-width:100%;background:var(--chrome);box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-md)}
.wk-ltflip .seg-btn{min-width:0;max-width:14rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wk-ltfliphint{padding:2px var(--sp-2);border-radius:var(--r-pill);background:var(--glass);color:var(--muted);font-size:var(--fs-small);white-space:nowrap}
.wk-ltimg.px{image-rendering:pixelated}
.wk-lttag{position:absolute;left:var(--sp-2);top:var(--sp-2);max-width:calc(100% - 2 * var(--sp-2));overflow:hidden;text-overflow:ellipsis}
.wk-ltcmp{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}
.wk-ltcmp .cmp{position:relative;width:100%;height:100%;overflow:hidden;box-shadow:var(--shadow-md)}
.wk-ltcmp .cmp>img,.wk-ltcmp .cmp-top img{width:100%;height:100%;object-fit:contain}
.wk-ltpane.is-failed>.wk-ltimg,.wk-ltpane.is-failed>.wk-lttag,.wk-ltcmp.is-failed>.cmp{display:none}
.wk-ltcmp.is-failed{display:flex;flex-direction:column;gap:var(--sp-3)}
.wk-lt .wk-ltfail{width:100%;margin:0;aspect-ratio:auto;max-height:none;min-height:12rem;cursor:auto}
.wk-ltth.is-failed .wk-ltthin{background:var(--well);outline:1px dashed var(--line-strong);outline-offset:-4px}
.wk-ltth.is-failed .wk-thimg{display:none}
.wk-ltthfail{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-width:0;color:var(--muted);font-size:var(--fs-micro);line-height:1.2;text-align:center;white-space:nowrap}
.wk-ltthfail>.ic{color:var(--faint)}
.wk-ltview{position:relative;flex:1 1 auto;min-height:0}
.wk-lt .rv-wavebox{height:min(28rem,72%)}
.wk-ltact{gap:var(--sp-3)}
.wk-lttitle{flex:0 0 auto;max-width:60%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-read);font-weight:650}
.wk-ltlabel{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wk-ltlabel[hidden]{display:none}
.wk-ltfacts{flex:none;margin-left:auto;color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums;white-space:nowrap}
.wk-ltpanel{padding:var(--sp-4)}
.wk-ltacts{display:flex;flex-direction:column;gap:var(--sp-2)}
.wk-ltacts .btn{justify-content:flex-start;min-height:40px}
.wk-ltacts .kbd{margin-left:auto}
.wk-ltask[hidden],.wk-ltmark[hidden],.wk-ltreqbtn,.wk-ltreqn{display:none}
.wk-ltreqsec{margin-top:var(--sp-5)}
.wk-ltreqsec>h2{margin:0 0 var(--sp-3)}
.wk-ltnone{margin:0;color:var(--muted)}
.wk-lt.is-synthetic .wk-ltreqsec{display:none}
.wk-ltkeys{position:absolute;top:calc(var(--top-h) + var(--sp-2));right:var(--sp-3);z-index:12;width:19rem;padding:var(--sp-2) var(--sp-4);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-lg);animation:lpop var(--t-fast) var(--ease)}
.wk-ltkeys[hidden]{display:none}
.wk-ltkeys .keys{grid-template-columns:7rem minmax(0,1fr)}
.wk-ltkeys>.eyebrow{margin:var(--sp-2) 0 var(--sp-1)}
@media (hover:none),(pointer:coarse){.wk-lthint,.wk-ltkeysbtn{display:none}}
@container (max-width:755px){.wk-hsprites{grid-template-columns:minmax(0,1fr)}.wk-hsel{position:static;order:-1}}
@media (max-width:900px){
.wk-lt{grid-template-rows:var(--top-h) auto minmax(0,1fr) auto auto auto;grid-template-areas:"top" "tools" "stage" "strip" "act" "panel"}
.wk-lt .shell-panel{position:static;z-index:auto;height:auto;max-height:50dvh;padding:var(--sp-2) var(--sp-3) max(var(--sp-2),env(safe-area-inset-bottom));border-left:0;border-top:1px solid var(--line);box-shadow:none}
.wk-ltacts{flex-direction:row}
.wk-ltacts .btn{flex:1 1 0;justify-content:center;min-height:44px}
.wk-ltacts .kbd{display:none}
.wk-ltreqbtn{display:inline-flex}
.wk-ltreqsec{display:none;margin-top:var(--sp-3);max-height:36dvh;overflow:auto}
.wk-ltpanel.is-open .wk-ltreqsec{display:block}
.wk-lt.is-synthetic .wk-ltreqbtn{display:none}
.wk-ltstrip{display:flex;align-items:center;gap:var(--sp-2);padding:var(--sp-2) var(--sp-3);overflow-x:auto;overflow-y:hidden}
.wk-ltsec{display:none}
.wk-ltth{flex:none;width:72px;margin:0}
.wk-ltthin .wk-thsound{padding:3px}
.wk-ltthin .wk-thdur{display:none}
.wk-lthint{display:none}
}
@media (max-width:900px) and (max-height:560px) and (orientation:landscape){
.wk-lt{--top-h:48px;--strip-w:96px;grid-template-columns:var(--strip-w) minmax(0,1fr) auto;grid-template-rows:var(--top-h) auto minmax(0,1fr) auto;grid-template-areas:"top top top" "strip tools tools" "strip stage stage" "strip act panel"}
.wk-lt.no-strip{--strip-w:0px}
.wk-ltstrip{display:block;padding:0 var(--sp-2) var(--sp-2);overflow-x:hidden;overflow-y:auto;border-top:0;border-right:1px solid var(--line)}
.wk-ltth{width:100%;margin:var(--sp-2) 0 0}
.wk-lt .shell-panel{position:relative;justify-content:center;max-height:none;padding:var(--sp-1) var(--sp-2);overflow:visible;border-top:1px solid var(--line)}
.wk-ltacts .btn{flex:none;min-height:36px}
.wk-ltmark .wk-lbit{display:none}
.wk-ltreqsec{position:absolute;right:var(--sp-2);bottom:calc(100% + var(--sp-2));z-index:5;width:min(22rem,calc(100vw - 2 * var(--sp-3)));max-height:70dvh;margin:0;padding:var(--sp-3);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-lg)}
}
@media (max-width:599px){
.wk-contact,.wk-contact.is-big{grid-template-columns:repeat(auto-fill,minmax(96px,1fr))}
.wk-fig.px .wk-frame{padding:var(--sp-3)}
.wk-track{grid-template-columns:44px minmax(0,1fr) auto 44px 44px;grid-template-areas:"play name name name name" "play wave dur look ask";row-gap:0}
.wk-track .wk-tname{padding-top:var(--sp-1)}
.wk .wk-fig.wk-wide>figcaption,.wk .wk-fig.wk-wide .wk-plmore{padding-inline:var(--sp-4)}
.wk .wk-fig.wk-wide .wk-showall{margin-inline:var(--sp-4)}
.wk .wk-fig.wk-wide>.wk-figtb{margin-right:var(--sp-4)}
.wk-track .wk-play{grid-area:play}
.wk-track .wk-tname{grid-area:name}
.wk-track .wk-wave{grid-area:wave;height:22px}
.wk-track .wk-dur{grid-area:dur}
.wk-track .wk-trkask{grid-area:ask;width:44px;height:44px;opacity:1}
.wk-track .wk-trklook{grid-area:look}
.wk-fspec{grid-template-columns:minmax(0,1fr)}
.wk-ftile{padding:var(--sp-4)}
.wk-f1{font-size:2rem}
.wk-hstage{padding:var(--sp-3)}
.wk-hhead{padding:var(--sp-3)}
ul.wk-files{grid-template-columns:minmax(0,1fr)}
.wk-ltback .lbl,.wk-ltkind{display:none}
.wk-lttop{grid-template-columns:minmax(0,1fr) auto auto;column-gap:var(--sp-2);padding:0 var(--sp-3)}
.wk-lttop .shell-id{gap:var(--sp-2)}
.wk-ltact{padding-inline:var(--sp-3)}
.wk-ltacts{flex-wrap:wrap}
.wk-ltacts .btn{flex:1 0 auto;padding-inline:10px}
.wk-ltacts .wk-ltask{flex:100 0 auto}
.wk-ltask .lbl{white-space:nowrap}
.wk-ltmark .wk-lbit{display:none}
.wk-ltmark,.wk-ltreqbtn{min-width:var(--h-touch)}
.wk-ltreqbtn .lbl{display:none}
.wk-ltreqn{display:inline;font-variant-numeric:tabular-nums}
}
@media (hover:none) and (min-width:600px),(pointer:coarse) and (min-width:600px){.wk-track{grid-template-columns:44px minmax(7rem,1fr) minmax(6rem,1.5fr) 3.2rem 44px 44px}}
@media (hover:none),(pointer:coarse){.wk-trkask{width:44px;height:44px;opacity:1}.wk-pad{min-height:64px}.wk-padlook{right:-6px;bottom:-6px;width:44px;height:44px;border:0;background:none;color:var(--muted);-webkit-backdrop-filter:none;backdrop-filter:none;opacity:1}.wk-padlook::before{content:"";position:absolute;inset:10px;z-index:-1;border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface-1)}.wk-pad .wk-padwave{margin-right:22px}}
@media (pointer:coarse){.wk-missing.is-inline::after{content:"";position:absolute;inset:-12px -2px}}
@media (pointer:coarse){
.wk-lt .seg-btn,.wk-hhead .seg-btn{min-width:var(--h-touch);height:var(--h-touch);justify-content:center}
.wk-lttop .btn{min-width:var(--h-touch);min-height:var(--h-touch)}
.wk-plrep,.wk-drep,.wk-showall{min-height:var(--h-touch)}
.wk-dbtn,.wk-dplay{width:var(--h-touch);height:var(--h-touch)}
.wk-dsub{overflow:visible}
.wk-dfrom{position:relative;display:inline-block;max-width:calc(100% - 3em);margin:-14px -6px;padding:14px 6px;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom}
.wk-dvolrow{min-height:var(--h-touch)}
.wk-dock .wk-dvol{height:var(--h-touch)}
.wk-dock.is-side .wk-dctl{gap:0}
.wk-vbar{height:52px}
.wk-vbtn{width:var(--h-touch);height:var(--h-touch)}
.wk-fidx,.wk-dq{min-height:var(--h-touch)}
}
</style>`;
