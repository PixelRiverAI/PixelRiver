// The pick's part of the review page (./review-page.mts), for the kind ./review-pick.mts registers: browser code, sent
// as source text (pickView, in ./review-pick-view.page.mjs, re-exported here), and its styles. A pick shows every
// candidate of a bake-off at once, so it puts its own tools row, stage and side panel in the review's shell, under the
// shell's top bar (the game's name, Home, what is asked, the pills):
//   - comparing: the candidates under their blind letters in cells of one size (each in the game or as the asset alone,
//     side by side, flipped against another candidate or the target, or one at a time with the others in a strip, with
//     a magnifier lens on press-and-hold or a held Z), the target in a column of its own, or, for sound, a card per
//     candidate with its waveform; the panel with the brief, the agent judge's ranking (closed until asked for) and the
//     candidate shown; one button under each candidate picks it, another leaves a note on the picture (or clip) it
//     shows, which the panel lists, and a sheet asks why before the pick is sent with those notes;
//   - after the send: the view turns over in place to who made what, with each candidate's picture, maker and license,
//     or, for a tie handed back, to a screen that names no maker; a pick the agent closed (the candidates changed)
//     says so in the same place.
// Everything it shows arrives as data and is drawn with textContent; its pictures and sounds come from the page's own
// origin by index. Work in progress (the pick, the reason, the notes, what was looked at) is kept in localStorage until
// it is sent.
import { CHECKER } from './ui-kit.mts';
import { pickView } from './review-pick-view.page.mjs';

export { pickView };

/** `rules` (one rule a line) with every selector inside the pick's shell. */
const scoped = (rules: string) => rules.trim().split('\n').map((line) => (line.startsWith('@') || line.startsWith('}') ? line : line.replace(/^[^{]+/, (list) => list.split(',').map((sel) => `.is-pick ${sel.trim()}`).join(',')))).join('\n');

/**
 * The pick's styles, after the review's: its place in the shell (it has no strip and no action row; the shell's own
 * tools row, stage and panel are not drawn), a neutral ground behind an asset shown alone in the light theme, the stage's grid with the target's column, the panes' bars, the sound
 * cards, the panel's sections, the send sheet, and the ending.
 */
export const PICK_CSS = `<style>
.app.review.is-pick{--strip-w:0px;--rv-tools-h:var(--tools-h)}
.app.review.is-pick.pk-end{--rv-tools-h:0px}
.app.review.is-pick>.rstrip,.app.review.is-pick>.rv-tools,.app.review.is-pick>.rv-main:not(.pk-stage),.app.review.is-pick>.rv-act,.app.review.is-pick>.rv-panel:not(.pk-panel){display:none}
.app.review.is-pick.no-panel>.pk-panel{display:flex}
.app.review.is-pick.pk-end [data-fk="rv-help"]{display:none}
${scoped(`
.num.xl{min-width:36px;height:36px;font-size:var(--fs-read);border-radius:var(--r-md)}
.num.tgt{color:var(--tgt);box-shadow:inset 0 0 0 1px var(--tgt-line);background:linear-gradient(var(--tgt-soft),var(--tgt-soft)),var(--surface-1)}
.pill .ic{flex:none}
.pk-tools{overflow-x:auto;overflow-y:hidden;scrollbar-width:none}
.pk-tools .hint{display:inline-flex;align-items:center;gap:6px;color:var(--muted);font-size:var(--fs-small);white-space:nowrap}
.tgt-btn[aria-pressed="true"]{color:var(--tgt);background:var(--tgt-soft)}
.pk-stage{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto auto minmax(0,1fr) auto}
.pk-stage>.rv-line{grid-area:1/1/2/3}
.pk-stage>.pk-notice{grid-area:2/1/3/3}
.pk-stage>.stage{grid-area:3/1/4/2;min-width:0}
.pk-stage>.tgt-col{grid-area:3/2/5/3}
.pk-stage>.film{grid-area:4/1/5/2;min-width:0}
.pk-notice{display:flex;align-items:center;gap:var(--sp-2);min-height:40px;padding:8px var(--sp-4);border-bottom:1px solid var(--edt-line);background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);color:var(--text)}
.pk-notice[hidden]{display:none}
.pk-notice>.ic{flex:none;color:var(--edt)}
.stage>.toasts{top:12px;max-width:min(620px,calc(100% - 24px))}
.pk-stage.flipping .toasts{top:66px}
.pk-stage .float{width:max-content;justify-content:center;flex-wrap:wrap}.pk-stage .float .tb{flex:none;padding-inline:6px}
.pk-stage.loupe-on .vp{cursor:none}
.pk-stage.loupe-on .vp-hint{opacity:0}
.tgt-col{display:flex;flex-direction:column;min-height:0;padding:0 var(--sp-4) var(--sp-4);border-left:1px solid var(--line);background:var(--chrome)}
.tgt-col[hidden]{display:none}
.tgt-col>.eyebrow{flex:none;display:flex;align-items:center;gap:6px;height:36px;color:var(--tgt)}
.tgt-col .pane{position:relative;flex:none}
.tgt-col .snd{flex:none}
.cv{position:absolute;inset:0}
.cv img,.cv video{display:block;width:100%;height:100%;object-fit:contain;pointer-events:none;-webkit-user-drag:none}
.cv.alone,.cf-hero.alone{${CHECKER(18)}}
.ph{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:16px;text-align:center;color:var(--muted)}
.ph-ico{display:grid;place-items:center;width:52px;height:52px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);color:var(--muted)}
.ph-files{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.pane.focus .vp{box-shadow:0 0 0 1px var(--line-field),var(--shadow)}
.pane.is-target .vp{box-shadow:0 0 0 2px var(--tgt)}
.pane.is-win .vp{box-shadow:0 0 0 2px var(--accent-line),0 0 0 6px var(--accent-soft)}
.bar{flex-wrap:wrap;align-content:flex-start;gap:6px var(--sp-2);height:auto;min-height:44px;padding-top:var(--sp-2)}
.bar-label{height:28px;padding:0 2px}
.bar-sub{color:var(--muted);font-size:var(--fs-small)}
.bar-break{flex-basis:100%;height:0;margin-top:-6px}
.pager{display:inline-flex;align-items:center;gap:1px;color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums}
.pager .tbtn{min-width:24px;height:26px;padding:0 3px}
.pk-pick .ic{color:var(--gold)}
.pk-pick[aria-pressed="true"]{border-color:var(--accent-line);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--accent-text)}
.pk-pick[aria-pressed="true"] .ic{color:inherit}
.pk-note .ic{color:var(--muted)}
.pk-note.has-note{border-color:var(--edt-line);color:var(--text)}
.pk-note.has-note .ic,.pn-tag .ic{color:var(--edt)}
.pn-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--edt)}
.mt-note{position:absolute;right:3px;top:3px;display:grid;place-items:center;width:18px;height:18px;border-radius:50%;background:var(--surface-1);color:var(--edt);box-shadow:0 0 0 1px var(--edt-line)}
.mthumb .mt-note .ic{position:static;margin:0;color:inherit}
.pn-row{margin-top:var(--sp-2);padding:8px 10px;border-radius:var(--r-md);background:var(--well)}
.pn-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px var(--sp-2)}
.pn-head .mono{font:var(--fs-small)/1.4 var(--font-code);color:var(--muted)}
.pn-text{margin-top:6px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--text)}
.cf-hero.pn-pic{margin:var(--sp-4) auto;box-shadow:0 0 0 1px var(--line)}
.fi.is-target .fi-btn{box-shadow:0 0 0 1px var(--tgt-line)}
.fi.is-target.focus .fi-btn{box-shadow:0 0 0 2px var(--tgt)}
.fi.is-win .fi-btn{box-shadow:0 0 0 2px var(--accent-line)}
.fi-img{display:grid;place-items:center;height:58px;color:var(--muted)}
.fi-img img{display:block;height:58px;width:100%;object-fit:cover}
.fi-mark{position:absolute;right:4px;top:4px;display:grid;place-items:center;width:18px;height:18px;border-radius:50%;background:var(--accent);color:var(--accent-ink)}
.snd-wrap{position:absolute;inset:0;overflow:auto;display:flex;flex-direction:column;align-items:center;gap:var(--sp-4);padding:calc(var(--sp-5) + var(--toast-room,0px)) var(--sp-5) var(--sp-7)}
.snd-wrap::before,.snd-wrap::after{content:"";flex:1 1 0}
.snd-grid{display:grid;grid-template-columns:repeat(var(--cols,2),minmax(0,1fr));gap:var(--sp-4);width:100%;max-width:1080px}
.snd{position:relative;display:flex;flex-direction:column;gap:var(--sp-3);padding:var(--sp-4);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);cursor:pointer;transition:border-color var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease)}
.snd:hover{border-color:var(--line-strong)}
.snd.is-win{border-color:var(--accent-line);box-shadow:0 0 0 4px var(--accent-soft)}
.snd-top{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);min-width:0}
.snd-name{font-weight:600;font-size:var(--fs-read);white-space:nowrap}
.snd-mid{display:flex;align-items:center;gap:var(--sp-3);min-width:0}
.snd-foot{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);min-height:32px}
.snd-time{color:var(--muted);font:var(--fs-small)/1 var(--font-code);font-variant-numeric:tabular-nums}
.play{position:relative;display:grid;place-items:center;width:56px;height:56px;border-radius:50%;flex:none;border:1px solid var(--line-strong);background:var(--surface-2);color:var(--text);transition:background var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease),transform var(--t-press) var(--ease)}
.play:hover{background:var(--surface-3);border-color:var(--line-field)}
.play:active{transform:scale(.96)}
.play.sm{width:32px;height:32px}
.play.off{color:var(--muted);opacity:.6;cursor:default}
.play:disabled{opacity:.45;transform:none}
.snd.playing .play,.play.on{border-color:var(--accent-line);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--accent-text)}
.wave{position:relative;flex:1;min-width:0;height:72px;overflow:hidden}
.wave canvas{display:block;width:100%;height:calc(100% + 26px)}
.snd.tgt{border-color:var(--tgt);box-shadow:0 0 0 1px var(--tgt);cursor:default}
.snd-wrap>.snd.tgt{width:100%;max-width:1080px}
.clipseg .seg-btn{height:24px;padding:0 8px;font-size:var(--fs-small)}
.snd.queued::before{content:"";position:absolute;left:var(--sp-3);right:var(--sp-3);top:-1px;height:2px;background:var(--accent-line)}
.next-hint{margin:0;padding:var(--sp-3) 18px;border-bottom:1px solid var(--line-soft)}
.sec>.eyebrow{margin:0 0 var(--sp-2)}
.sec>.eyebrow:not(:first-child){margin-top:var(--sp-4)}
.sec>.sec-hint:first-of-type{margin-top:0}
.sec>.btn+.sec-hint{margin-top:var(--sp-2)}
.ta{min-height:60px;max-height:220px}
.chips+.ta{margin-top:var(--sp-2)}
.brief-text{font-size:var(--fs-read);line-height:1.5;color:var(--text);white-space:pre-wrap;overflow-wrap:anywhere}
.crit{display:flex;flex-direction:column;gap:6px}
.crit li{display:flex;gap:var(--sp-2);align-items:flex-start;color:var(--text)}
.crit .num{min-width:20px;height:20px;font-size:var(--fs-micro);color:var(--muted)}
.blindnote{display:flex;gap:var(--sp-2);align-items:flex-start;margin-top:var(--sp-3);color:var(--muted)}
.blindnote .ic{margin-top:1px}
.lic{margin-top:var(--sp-3)}
.media-row{display:flex;flex-wrap:wrap;gap:var(--sp-2)}
.mthumb{position:relative;display:block;width:96px;aspect-ratio:3/2;border-radius:var(--r-md);overflow:hidden;background:var(--raised);box-shadow:0 0 0 1px var(--pane-line);transition:box-shadow var(--t-fast) var(--ease)}
.mthumb img{display:block;width:100%;height:100%;object-fit:cover}
.mthumb.alone{${CHECKER(12)}}
.mthumb.alone img{object-fit:contain}
.mthumb:hover{box-shadow:0 0 0 1px var(--line-field)}
.mthumb[aria-current="true"]{box-shadow:0 0 0 2px var(--accent-line)}
.mthumb .ic{position:absolute;inset:0;margin:auto;color:var(--muted)}
.mthumb.wide{width:100%}
.fchip{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 11px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface-1);font-size:var(--fs-small);font-weight:600;color:var(--text);max-width:100%}
a.fchip:hover{border-color:var(--accent-line);color:var(--accent-text)}
.fchip .mono{font-family:var(--font-code);font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fchip.dim{color:var(--muted);font-weight:400}
.cliplist{display:flex;flex-direction:column;gap:4px}
.cliprow{display:flex;align-items:center;gap:10px;padding:5px 8px 5px 5px;margin:0 -5px;border-radius:var(--r-md);text-align:left;width:calc(100% + 10px)}
.cliprow:hover{background:var(--hover)}
.cliprow[aria-current="true"]{background:var(--accent-soft)}
.cliprow .grow{display:flex;flex-direction:column;min-width:0}
.cliprow b{font-weight:600}
.cliprow .mono{font:var(--fs-small)/1.4 var(--font-code);color:var(--muted)}
.scores{display:flex;flex-direction:column;gap:var(--sp-2)}
.score{display:grid;grid-template-columns:minmax(0,1fr) 70px 30px;gap:10px;align-items:center}
.score span:first-child{color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.score.mean span:first-child{color:var(--text);font-weight:600}
.sbar{height:6px;border-radius:var(--r-sm);background:var(--well);box-shadow:inset 0 0 0 1px var(--line);overflow:hidden}
.sbar i{display:block;height:100%;border-radius:var(--r-sm);background:var(--accent-line)}
.score.mean .sbar i{background:var(--text)}
.sval{font:600 var(--fs-small)/1 var(--font-code);text-align:right;font-variant-numeric:tabular-nums}
.quote{margin-top:10px;padding:9px 12px;border-radius:var(--r-md);background:var(--well);box-shadow:inset 3px 0 0 var(--accent-line);color:var(--text);line-height:1.5;overflow-wrap:anywhere}
.jlist{display:flex;flex-direction:column;gap:2px;margin-top:var(--sp-3)}
.jrow{display:grid;grid-template-columns:16px auto minmax(0,1fr) 34px;align-items:center;gap:6px 10px;padding:8px;margin:0 -8px;border-radius:var(--r-md);text-align:left;width:calc(100% + 16px);transition:background var(--t-fast) var(--ease)}
.jrow:hover{background:var(--hover)}
.jrow.cur{background:var(--accent-soft)}
.jrank{color:var(--muted);font:600 var(--fs-small)/1 var(--font-code);text-align:center}
.jwhy{grid-column:3/5;color:var(--muted);font-size:var(--fs-small);line-height:1.4;overflow-wrap:anywhere}
.jrow .jtop{color:var(--gold)}
.judge-verdict{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.judge-body{margin-top:var(--sp-3)}
.tie[aria-pressed="true"]{border-color:var(--edt-line);background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);color:var(--edt)}
.row-btns{display:flex;flex-wrap:wrap;gap:var(--sp-2);margin-top:var(--sp-3)}
.cf-hero{position:relative;margin:var(--sp-4) auto 0;border-radius:var(--r-md);overflow:hidden;background:var(--stage);box-shadow:0 0 0 2px var(--accent-line)}
.cf-hero img,.cf-hero video{display:block;width:100%;height:100%;object-fit:contain}
.cf-hero.peek{margin:0;box-shadow:none}
.cf-sound{display:flex;align-items:center;gap:var(--sp-4);margin-top:var(--sp-4);padding:var(--sp-4);border:1px solid var(--accent-line);border-radius:var(--r-md);background:var(--surface-1)}
.cf-sum{margin-top:var(--sp-4);font-size:var(--fs-read);font-weight:600;overflow-wrap:anywhere}
.cf-line{display:flex;gap:var(--sp-2);align-items:flex-start;margin-top:var(--sp-3);color:var(--muted)}
.cf-line .ic{flex:none;margin-top:1px}
.cf-line.warn{color:var(--text)}
.cf-line.warn .ic{color:var(--edt)}
.sheet-foot .foot-note b{color:var(--text)}
.pk-panel .insp-toggle .it-name{color:var(--text);white-space:nowrap}
.pk-end-stage{grid-row:2/-1;grid-column:1/-1;overflow:auto;background:var(--bg);outline:none}
.pk-end-stage>.rv-line{position:sticky;top:0;z-index:2}
.pk-end-col{width:100%;max-width:var(--page-w);margin:0 auto;padding:var(--sp-6) var(--sp-4) var(--sp-7)}
.pk-end-col .closing-body>.notice{margin:0 0 var(--sp-5)}
.pk-end-col .notice>p{margin:0}
.pk-h{margin:0 0 var(--sp-3);font:700 var(--fs-title)/1.25 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.pk-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(232px,1fr));gap:var(--sp-4)}
.pk-card{display:flex;flex-direction:column;gap:var(--sp-2);min-width:0;padding:var(--sp-3);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1)}
.pk-card.is-win{border-color:var(--acc);box-shadow:0 0 0 3px var(--acc-soft)}
.is-fresh .pk-card{animation:pk-in .3s var(--ease) backwards;animation-delay:calc(.3s + min(var(--i),5) * .08s)}
.pk-thumb{display:block;width:100%;aspect-ratio:16/9;object-fit:contain;border-radius:var(--r-md);background:var(--raised)}
.pk-snd{display:flex;align-items:center;justify-content:center;gap:var(--sp-3);color:var(--muted)}
.pk-card-top{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2)}
.pk-letter{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:var(--r-sm);background:var(--raised);font:700 var(--fs-ui)/1 var(--font-brand)}
.pk-card.is-win .pk-letter{background:var(--acc);color:var(--acc-ink)}
.pk-who{flex:1 1 72px;min-width:0;font-weight:600;overflow-wrap:anywhere}
.pk-lic,.pk-judge{color:var(--muted);font-size:var(--fs-ui);overflow-wrap:anywhere}
.pk-lic.is-warn{color:var(--edt);font-weight:600}
.pk-more{margin-top:auto;color:var(--muted);font-size:var(--fs-small)}
.pk-more>summary{display:inline-flex;align-items:center;min-height:24px;padding:0 6px;margin-left:-6px;border-radius:var(--r-sm);font-weight:600;cursor:pointer}
.pk-more>summary:hover{background:var(--hover);color:var(--text)}
.pk-more p{margin-top:6px;overflow-wrap:anywhere}
.pk-reason{margin-top:var(--sp-5);max-width:72ch;font-size:var(--fs-read);line-height:1.55;overflow-wrap:anywhere}
.pk-reason b{color:var(--muted);font-weight:600}
.pk-foot{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-3) var(--sp-4);margin-top:var(--sp-5)}
.pk-tally{flex:1 1 240px;min-width:0;color:var(--muted);font-size:var(--fs-read)}
.pk-run{display:inline-flex;align-items:center;white-space:nowrap}
.closing-icon.is-word{width:fit-content;min-width:56px;max-width:100%;padding:0 var(--sp-4);overflow-wrap:anywhere}
.cv img.px,.fi-img img.px,.mthumb img.px,.cf-hero img.px,img.pk-thumb.px{image-rendering:pixelated}
@keyframes pk-in{from{opacity:0;transform:translateY(8px)}}
@media (max-width:1199px){
.pk-tools .hint{display:none}
}
@media (max-width:900px){
.tgt-col{display:none}
.pk-panel .insp-toggle{position:relative;flex:none;height:46px;padding-top:6px}
.pk-panel .insp-toggle::before{content:"";position:absolute;left:50%;top:5px;width:36px;height:4px;margin-left:-18px;border-radius:var(--r-pill);background:var(--line-strong)}
.fi-img,.fi-img img{height:50px}
.snd-wrap{padding:calc(var(--sp-3) + var(--toast-room,0px)) var(--sp-3) var(--sp-6);gap:var(--sp-3)}
.snd-grid{grid-template-columns:minmax(0,1fr);gap:var(--sp-3)}
.wave{height:56px}
.pk-end-col{padding-top:var(--sp-5)}
.pk-foot .btn{flex:1 1 100%}
}
@media (min-width:721px) and (max-width:900px){
.pk-sheet{width:min(680px,calc(100vw - 32px));height:auto;max-height:calc(100dvh - 48px);margin:auto;border:1px solid var(--line-strong);border-radius:var(--r-lg)}
}
`)}
@media (prefers-color-scheme:light){:root:not([data-theme="dark"]) .is-pick .cv.alone,:root:not([data-theme="dark"]) .is-pick .cf-hero.alone,:root:not([data-theme="dark"]) .is-pick .mthumb.alone{background-color:#fff;--check-b:var(--rv-tint,rgba(0,0,0,.1))}}
:root[data-theme="light"] .is-pick .cv.alone,:root[data-theme="light"] .is-pick .cf-hero.alone,:root[data-theme="light"] .is-pick .mthumb.alone{background-color:#fff;--check-b:var(--rv-tint,rgba(0,0,0,.1))}
</style>`;
