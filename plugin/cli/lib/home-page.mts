// The Home page: one page for a game, in the owner's words. Three parts: Your turn (what waits on the owner), The
// game now (the look they picked beside today's build, the milestone in work, what done means) and So far (one dated
// trail). The header says what the agent is doing. `pixelriver home` opens it; a command that adds something for the
// owner links to it (./home-link.mts).
//
// It is page kind `home`: scripted, reopenable, on the game's own port, with a plain address (`rootRedirect`) and an
// idle lifetime. It is no consent gate: it never shows a key field, never receives the address of a key or approval
// page, and approves, spends or stores nothing. What it can do is start Play (`open-play`, a checked POST:
// ./play-launch.mts opens the game in a tab beside it).
// Everything it shows comes from ./home-data.mts as data; the page draws it with textContent only, and pictures come
// from its own origin by index (`f/0` the look the owner picked, `f/1` the game now), never by path.
//
// A review opens inside the page, at `#/review/<id>` (./review-page.mts and the kinds registered with it: a round of
// items to mark, ./review-round.mts; a blind pick between candidates, ./review-pick.mts; the Style Browser, ./review-styles.mts; a
// pick among a recipe run's takes, ./review-take.mts; an approval of a recipe run's result, ./review-result.mts). A row of Your turn with such a place has the button that opens it; a review
// that was sent comes back here and says so in one toast. A review's sends (a note, a mark, the round) are checked
// POSTs of this page, and its files are served by index after the page's own two.
//
// The game's wiki opens inside the page too, at `#/wiki/<page>` (`#/wiki/` its front page, `#/wiki/<folder>/` a
// folder): the server half is ./wiki-view.mts (the index, a page, a search, the media by index from WIKI_FILES_FROM,
// the owner's edit requests), the viewer ./wiki-view.page.mjs with its media (./wiki-media.page.mjs) and asking
// (./wiki-ask.page.mjs) modules. The header's Wiki link opens it from anywhere, the plan
// card's link opens the plan. A request is a checked POST of this page and keeps the owner in the wiki.
//
// The Workshop opens inside the page too, at `#/workshop` (the Library of everything made), `#/workshop/thing/<id>` (a
// thing's history, with `/run/<run>` its run's dock or `/compare/<stage>` one stage down its runs) and
// `#/workshop/recipes` (the shelf): the server half is ./workshop-view.mts (its data from ./recipes/workshop-data.mts,
// its pictures by index from WORKSHOP_FILE_BASE), the pages ./workshop.page.mjs and the modules beside it. The header's
// Workshop link says how many things wait for the owner. A run request is a checked POST of this page: it asks the agent,
// never runs or spends anything, and grants no consent of its own.
// The owner's set-aside of a result the agent approved is a checked POST too: their own word, as the approval page's.
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { ACTIVITY_FILE } from './activity.mts';
import { LEDGER_FILE } from './agent-ledger.mts';
import { TRAIL_SHOWN, agentHears, historyKey, homeData } from './home-data.mts';
import { newestPlay, sendSteering } from './steering.mts';
import { startRebuild } from './play.mts';
import { playableBuilds, readNote, SESSION_ID_RE } from './play.mts';
import { HOME_IDLE_MS, HOME_KIND, HOME_MAX_MS } from './home-link.mts';
import { beforeBuild } from './game-start.mts';
import { LISTEN_DIR, listensFor, markHomeTab, markHomeUsed } from './listening.mts';
import { isPlayable, newestPlayable, readVersions, startVersionJob } from './play-versions.mts';
import type { SpawnJob } from './play-versions.mts';
import { isViteProject } from './kit-driver.mts';
import { CLI_ROOT } from './paths.mts';
import { MARK_INK, SAMPLE_GROUNDS } from './play-review.mts';
import { MAX_NOTE_ITEMS, MAX_NOTE_NAME, MAX_NOTE_TEXT, PLAY_DIR, sessionIds, checkpointOpen } from './play.mts';
import { MAX_PEN_POINTS } from './targets.mts';
import { PROJECT_FILE, findProjectRoot, readProject } from './project.mts';
import { grantedProject } from './machine-record.mts';
import { KIT_CSS, KIT_SCRIPT, jsonForScript } from './review-kit.mts';
import { REVIEW_FILES_FROM, REVIEW_MAX_BODY, reviewData, reviewFiles, reviewScriptArgs, reviewStyles, reviewSubmit } from './review-page.mts';
import { homeApp, homeFirstTheme } from './home-page.page.mjs';
import { launchAnswer, launching, launchTab, renderPlayWait, startLaunch } from './play-launch.mts';
import type { LaunchHolder, LaunchSpawn } from './play-launch.mts';
import { modeBar, MODE_BAR_CSS } from './mode-bar.mts';
import { studio, STUDIO_CSS } from './studio.mts';
import { interviewAction, interviewServices, pictureSettings, readInterviewMode, readOpenHomeAtStart } from './interview-services.mts';
import { interviewArt, interviewArtAction } from './interview-art.mts';
import type { InterviewArtHolder } from './interview-art.mts';
import { GAME_BRIEF_CSS, gameBrief, gameBriefKit, newGame, saveGameBrief, styleUiButton } from './game-brief.mts';
import { modelPlan } from './model-plan.mts';
import { interviewSound, SOUND_CSS } from './interview-sound.page.mjs';
import { objectWorkshop, OBJECT_WORKSHOP_CSS } from './object-workshop.mts';
import { gameCatalog, objectImpact } from './game-objects.mts';
import { artReferences } from './art-references.mts';
import './review-round.mts';
import './review-pick.mts';
import { briefLooks, previewStyleUi } from './review-styles.mts';
import { interview, interviewChat, interviewConversation, ownerRound, sendInterview } from './interview.mts';
import './review-take.mts';
import './review-result.mts';
import { clipEnded, clipFrameAt, clipFrameRect, clipPlayer } from './review-result.page.mjs';
import { addWorkshopFiles, BUILD_FILE_BASE, runsStampFiles } from './recipe-home.mts';
import { MARK_SVG } from './ui-kit.mts';
import { NIGHT } from './note-kit.mts';
import { homePaths, pixelriverHome } from './services/home.mts';
import { escapeHtml, htmlPage, registerPageKind } from './services/pages.mts';
import type { PageKindCtx, PageKindSpec, PagePrepareCtx } from './services/pages.mts';
import { unattendedReason } from './unattended.mts';
import { HOLD_ENDED_FILE, HOLD_FILE } from './owner-hold.mts';
import { playNotesStamp } from './turns.mts';
import { TARGETS_FILE } from './game-targets.mts';
import { SCENES_FILE } from './scene-store.mts';
import { SHOWN_FILE } from './shown-pictures.mts';
import { BRIEF_FILE, wikiRootFor } from './wiki.mts';
import { addWikiFiles, dropWikiCache, wikiApi, wikiSubmit } from './wiki-view.mts';
import type { WikiHolder } from './wiki-view.mts';
import { wikiAsk } from './wiki-ask.page.mjs';
import { WIKI_ASK_CSS } from './wiki-ask-style.mts';
import { wikiMedia } from './wiki-media.page.mjs';
import { WIKI_MEDIA_CSS } from './wiki-media-style.mts';
import { wikiView } from './wiki-view.page.mjs';
import { WIKI_CSS } from './wiki-view-style.mts';
import { field } from './guards.mts';
import { workshopApi, workshopSubmit, workshopOrigin } from './workshop-view.mts';
import { workshopSetAside } from './workshop-view.mts';
import type { WorkshopHolder } from './workshop-view.mts';
import { WORKSHOP_CSS } from './workshop-style.mts';
import { workshopView } from './workshop.page.mjs';
import { workshopLogic } from './workshop-logic.page.mjs';
import { workshopDock } from './workshop-dock.page.mjs';
import { workshopRuns, workshopRunsLogic } from './workshop-runs.page.mjs';
import { WORKSHOP_LOOK_CSS, workshopLook } from './workshop-look.mts';
import { BENCH_CSS, benchCreate, benchLogic, benchPanel, benchView, createLogic } from './bench-style.mts';
import { NOTES_PANEL_CSS, notesPanel } from './notes-panel.mts';
import { artViewer } from './art-viewer.page.mjs';
import { colourKit } from './colour-picker.page.mjs';

export const PAGE_KIND = HOME_KIND;
/** The CLI entry point `open-play` runs. */
const CLI_PATH = path.join(CLI_ROOT, 'pixelriver.mjs');
/** The 3D viewer's module, for the reviews that show a model. */
const THREE_VIEWER = path.join(CLI_ROOT, 'vendor', 'three-viewer', 'three-viewer.mjs');
/**
 * How often an open tab asks for news while it is visible; for how long one answer serves every tab whatever changed;
 * and for how long it serves while what it mostly follows is unchanged (inputsStamp), so an open tab with nothing new
 * reads the game a few times a minute rather than on every poll.
 */
const POLL_MS = 2000;
const DATA_TTL_MS = 1500;
const DATA_MAX_AGE_MS = 10_000;
/** How often a tab's poll may start the versions build job (play-versions.mts) when one waits and none runs. */
const VERSION_JOB_EVERY_MS = 2 * 60_000;

/** What a browser without a Home session gets, and what the plain address answers before any browser opened the page. */
export const NO_SESSION = Object.freeze({
  title: 'Open Studio with a fresh link',
  text: 'This link has expired or belongs to a different browser. Ask your agent to reopen Studio, or run pixelriver home in the game folder and open the link it prints.',
});
/** What the page says when the game folder cannot be read. */
export const CANNOT_READ = 'Home cannot read the game folder. Your agent has the detail. Nothing was lost.';
const NO_SCRIPT = 'This page needs JavaScript. You can also tell your agent your choice in chat.';

// ------------------------------------------------------------------------------------------------------ the CSS

const PAGE_CSS = `<style>
html,body{height:auto}
.home{display:flex;flex-direction:column;min-height:100dvh;font-size:var(--fs-ui)}
.home[hidden]{display:none}
#review:empty,#wiki:empty{display:none}
.home-bar{position:relative;flex:none;background:var(--bar-bg);color:var(--bar-text)}
.home-bar::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--strip)}
.home-bar-in,.home-col,.home-foot{width:100%;max-width:var(--page-w);margin:0 auto;padding-left:var(--sp-4);padding-right:var(--sp-4)}
.home-bar-in{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-3);min-height:var(--top-h);padding-top:var(--sp-3);padding-bottom:var(--sp-3)}
.home-id{display:flex;align-items:center;gap:10px;min-width:0}
.home-pic{width:100%;max-width:var(--page-w);margin:0 auto;padding:var(--sp-4)}
.home-retired{position:fixed;inset:0;z-index:90;display:grid;place-items:center;padding:var(--sp-4);background:color-mix(in srgb,var(--bg) 82%,transparent)}
.home-retired-in{max-width:26rem;padding:var(--sp-5);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-md)}
.home-retired-in h2{margin:0 0 var(--sp-2);font-size:var(--fs-title)}
.home-retired-in p{margin:0 0 var(--sp-4);color:var(--muted)}
.home-retired-acts{display:flex;flex-wrap:wrap;gap:var(--sp-2);justify-content:flex-end}
.home-pic[hidden]{display:none}
.home-pic-head{display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--sp-2) var(--sp-3);margin-bottom:var(--sp-4)}
.home-pic-id{flex:1 1 16rem;min-width:0}
.home .home-pic-id h1{margin:0;font:700 var(--fs-title)/1.25 var(--font-brand);overflow-wrap:anywhere}
.home .home-pic-id h1.is-note{max-width:72ch;font:600 var(--fs-read)/1.45 var(--font-ui);text-wrap:pretty}
.home-pic-meta{margin:2px 0 0;color:var(--muted);font-size:var(--fs-small);overflow-wrap:anywhere}
.home-pic-frame{display:block;width:100%;max-height:var(--pic-room,70dvh);padding:0;border:1px solid var(--line-soft);border-radius:var(--r-lg);background:var(--surface-2);overflow:hidden;cursor:zoom-in}
.home-pic-frame img{display:block;width:auto;height:auto;max-width:100%;max-height:calc(var(--pic-room,70dvh) - 2px);margin:0 auto}
.home-pic-frame.is-full{max-height:none;overflow:auto;cursor:zoom-out}
.home-pic-frame.is-full img{max-width:none;max-height:none}
.home-pic-frame img.is-pixel{image-rendering:pixelated}
.home .home-title{min-width:0;color:var(--bar-strong);font:700 var(--fs-title)/1.2 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em;overflow-wrap:anywhere}
.home-pills{display:flex;flex-wrap:wrap;gap:var(--sp-2)}
.home-bar .pill{border-color:var(--bar-line);background:var(--bar-fill);color:var(--bar-text)}
.home-agent{container:home-activity / inline-size;flex:1 1 0;min-width:0;height:22px;justify-content:flex-end;color:var(--bar-text);white-space:nowrap;overflow:hidden}
.home .home-wiki{color-scheme:dark;${NIGHT};display:inline-flex;align-items:center;gap:var(--sp-2);flex:none;min-height:var(--h-lg);padding:0 var(--sp-3) 0 10px;border:1px solid var(--bar-line);border-radius:var(--r-pill);background:var(--bar-fill);color:var(--bar-strong);font-weight:600;text-decoration:none;transition:border-color var(--t-fast) var(--ease),background var(--t-fast) var(--ease)}
.home .home-wiki:hover{border-color:var(--line-field);background:var(--surface-3)}
.home .home-wiki[aria-disabled="true"]{opacity:.55;cursor:not-allowed}
.home .home-wiki[aria-disabled="true"]:hover{border-color:var(--bar-line);background:var(--bar-fill)}
.home-wiki .num{min-width:20px;height:20px;padding:0 6px;border-radius:var(--r-pill);background:var(--surface-2);box-shadow:none;color:var(--muted);font-size:var(--fs-micro)}
.home-wiki-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--tgt);animation:home-ping 1.4s var(--ease) 3}
@keyframes home-ping{0%{box-shadow:0 0 0 0 var(--tgt-line)}70%{box-shadow:0 0 0 7px rgba(0,0,0,0)}100%{box-shadow:0 0 0 0 rgba(0,0,0,0)}}
@media (pointer:coarse){.home .home-wiki{min-height:var(--h-touch)}}
.home-plan-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:var(--sp-1) var(--sp-3);margin-bottom:var(--sp-3)}
.home .home-plan-head .home-ms{flex:1 1 14rem;margin-bottom:0}
.home .home-plan-open{flex:none;margin-right:-6px}
.home-agent::before{background:var(--bar-live);box-shadow:var(--bar-glow)}
.home-agent.is-quiet::before{background:var(--bar-text);box-shadow:none}
.home-agent>span{flex:none}
.home-agent>.agent-text{flex:0 1 auto;min-width:3ch;overflow:hidden;text-overflow:ellipsis}
.home-agent .agent-step{max-width:52ch}
.home-agent .agent-tail{font-variant-numeric:tabular-nums}
.home-agent>.agent-estimate{flex:0 1000 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:pre}
@container home-activity (max-width:365px){.home-agent>.agent-estimate{position:absolute;width:1px;height:1px;clip-path:inset(50%)}}
.home-jump{position:fixed;left:8px;top:8px;z-index:1000}
.home-jump:not(:focus){clip-path:inset(100%);pointer-events:none}
.home :is(a,button,h2,li,.home-sec,input){scroll-margin-block:calc(var(--pr-top,0px) + 10px) calc(var(--pr-bottom,0px) + 10px)}
.home a[aria-disabled="true"]{pointer-events:none;opacity:.55}
.home .home-question{display:flex;align-items:center;gap:8px;padding-block:8px;overflow-wrap:anywhere}
.home-col{flex:1 1 auto;padding-top:var(--sp-5);padding-bottom:var(--sp-7)}
.home-notices:empty{display:none}
.home-notices{margin-bottom:var(--sp-5)}
.home-notices .notice{margin:0 0 var(--sp-3)}
.home-notices .notice:last-child{margin-bottom:0}
.home-notices .notice>p{margin:0}
.home .home-said{margin:0 0 var(--sp-5);max-width:72ch;font-size:var(--fs-read);line-height:1.55;overflow-wrap:anywhere}
.home-said b{color:var(--muted);font-weight:600}
.home-sec{margin-top:var(--sp-6)}
.home-said+.home-sec,.home-notices+.home-sec,.home-col>.home-sec:first-child{margin-top:0}
.home .home-h{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-3);font:700 var(--fs-title)/1.25 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.home-sec.is-wait .home-h{color:var(--edt)}
.home-count{display:inline-grid;place-items:center;min-width:22px;height:22px;padding:0 6px;border:1px solid var(--edt-line);border-radius:var(--r-pill);background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);color:var(--edt);font:600 var(--fs-micro)/1 var(--font-ui);font-variant-numeric:tabular-nums}
.home .home-none{margin-top:var(--sp-2);max-width:72ch;font-size:var(--fs-read);line-height:1.55}
.home .rows{margin:var(--sp-3) 0 0}
.rows.turns .row{position:relative;padding-left:19px}
.rows.turns .row::before{content:"";position:absolute;left:-1px;top:-1px;bottom:-1px;width:3px;background:var(--edt)}
.rows.turns .row:first-child::before{border-top-left-radius:var(--r-lg)}
.rows.turns .row:last-child::before{border-bottom-left-radius:var(--r-lg)}
.rows.turns .row.is-quiet::before{background:var(--line-strong)}
.row-text{min-width:0}
.home .row-title,.home .row-detail{overflow-wrap:anywhere}
.home .row-detail+.row-detail{margin-top:0}
.home-now{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:var(--sp-5);align-items:start;margin-top:var(--sp-3)}
.home-now.is-single{grid-template-columns:minmax(0,1fr)}
.home-card{min-width:0;padding:var(--sp-4);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1)}
.home-look{padding:var(--sp-3)}
.home-look .cmp{cursor:ew-resize}
.home-look .cmp.is-alone{cursor:default}
.home-look .cmp.is-small>img{object-fit:scale-down}
.home .home-score{margin-top:var(--sp-3);font-size:var(--fs-read);line-height:1.5}
.home-score .muted{font-size:var(--fs-ui)}
.home-play{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-4);margin-top:var(--sp-3)}
.home .home-play p{flex:1 1 200px;min-width:0;color:var(--muted)}
.home .home-words{max-width:72ch;font-size:var(--fs-read);line-height:1.55}
.home .home-words+.home-words{margin-top:var(--sp-1)}
.home-look .home-words{margin-top:var(--sp-3)}
.home .home-ms{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--sp-1) var(--sp-2);margin-bottom:var(--sp-3);font:700 var(--fs-read)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
.home-ms .home-ms-title{color:var(--live)}
.home-ms .home-ms-count{display:none;color:var(--muted);font:400 var(--fs-ui)/1.3 var(--font-ui);letter-spacing:0;word-spacing:0;font-variant-numeric:tabular-nums}
.home-plan .marks li{align-items:start;font-size:var(--fs-ui);line-height:1.45}
.home-plan .marks svg{margin-top:2px}
.home-plan .marks .is-now{font-weight:600}
.home-plan .marks .is-todo{color:var(--muted)}
.home-plan .marks b{font-weight:600}
.home .home-line{margin-top:var(--sp-2);color:var(--muted)}
.home-line b{color:var(--text);font-weight:600}
.home .home-sub{margin:var(--sp-4) 0 var(--sp-2);padding-top:var(--sp-3);border-top:1px solid var(--line-soft);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.home-trail{margin-top:var(--sp-3);padding:var(--sp-1) var(--sp-4)}
.home .home-trail .rows{margin:0}
.home-trail .row>span{min-width:0;overflow-wrap:anywhere}
.home-trail li+li{border-top:1px solid var(--line-soft)}
.home-trail a.row{border-radius:var(--r-sm)}
.home-trail a.row>span:last-child{display:grid;place-items:center;color:var(--muted)}
.home-kind{display:none;color:var(--muted);font-weight:600}
.home-more{margin-top:var(--sp-2)}
.home .home-keep{margin-top:var(--sp-6);color:var(--muted)}
.home-foot{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:6px var(--sp-3);padding-top:var(--sp-4);padding-bottom:var(--sp-6);border-top:1px solid var(--line-soft);color:var(--faint);font-size:var(--fs-small)}
.home-foot b{color:var(--muted);font:700 var(--fs-small)/1 var(--font-brand)}
.home .toasts{position:fixed;top:calc(var(--top-h) + var(--sp-3))}
.home-noscript{max-width:var(--page-w);margin:var(--sp-6) auto;padding:0 var(--sp-4);font-size:var(--fs-read)}
@media (max-width:900px){
.home-now{grid-template-columns:minmax(0,1fr)}
.home-pills,.home-agent{flex:1 1 100%;margin-left:0}
.home-agent{justify-content:flex-start}
.home .toasts{top:auto;bottom:calc(var(--pr-bottom,0px) + var(--sp-4))}
}
@media (max-width:599px){.home .home-plan-open{flex-basis:100%;justify-content:flex-start;margin:0 0 0 -6px}}
@media (max-width:559px){
.home .home-wiki{gap:var(--sp-1);padding:0 10px}
.home-wiki-l{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap}
}
@media (max-width:560px){
.home-col{padding-top:var(--sp-4)}
.rows.turns .row{padding-left:var(--sp-4)}
.home-play .btn{width:100%}
.home-ms .home-ms-title{display:none}
.home-ms .home-ms-count,.home-kind{display:inline}
.home-plan .marks.tasks .is-done,.home-plan .marks.tasks .is-todo,.home-plan .home-line{display:none}
.home-trail{padding:var(--sp-1) var(--sp-3)}
}
</style>`;

// ------------------------------------------------------------------------------------------------- the server side

const safe = <T, F>(f: () => T, fallback: F): T | F => {
  try {
    return f();
  } catch {
    return fallback;
  }
};

/** What `homeData` gives, or the game folder that does not read. */
type HomeValue = { data: Awaited<ReturnType<typeof homeData>>; trouble?: undefined } | { trouble: 'cannot-read'; data?: undefined };
/**
 * The data every request of the page shares: the computation in flight (`promise`; `value` null until it is done), or
 * its answer, done at `at`, for the inputs whose stamp it took before it began.
 */
type DataEntry = { promise: Promise<HomeValue>; value: HomeValue | null; at: number; stamp: string };
/** What Home keeps for its life (ctx.state): the data every request shares, and the press that started Play. */
type HomeState = { data?: DataEntry | null; briefFiles?: string[]; versionJobAt?: number } & LaunchHolder & WikiHolder & WorkshopHolder & InterviewArtHolder;
/** What the page server hands the kind (services/pages.mts servePage). */
type HomeCtx = PageKindCtx<HomeState>;

/** The game a page is for: the project folder of its `--cwd`, or null when there is none. */
function gameRoot(ctx: PagePrepareCtx<HomeState> | HomeCtx) {
  const root = safe(() => findProjectRoot(ctx.cwd ?? process.cwd()), null);
  return root && existsSync(path.join(root, PROJECT_FILE)) ? root : null;
}

/** The time the page calls now (`deps.now`: a Date or a function, for a fixed clock). */
const nowOf = (ctx: HomeCtx) => {
  const n = ctx.deps?.now;
  return typeof n === 'function' ? n() : n instanceof Date ? n : new Date();
};

/**
 * A cheap stamp of what Home's data mostly follows: the size and times of project.json, plan.md, log.md, activity.json
 * (every hook event of the agent writes it, so an agent at work moves it all the time), the agent ledger, the folder of
 * the waits that listen (listening.mts), the PixelRiver home's pending pages (a key, an approval, the Play window) and its
 * interviews (a question, a reply, a new round), the brief, the scene and target stores, the play sessions (the newest
 * ones' folders and session.json: a build the Play window starts, a review round) and the playtest runs (a new capture),
 * the owner's pause and what they sent the build (the notes' folders), the pictures the agent showed the owner, and the
 * recipe runs (each log and its choices), which change with no hook event when the owner works while the agent waits.
 * Equal stamps let an answer serve until DATA_MAX_AGE_MS; anything else it shows (a file deeper in those folders, the
 * clock's minutes) is at most that old.
 */
function inputsStamp(ctx: HomeCtx, root: string | null) {
  if (!root) return '';
  const parts: string[] = [];
  const stamp = (file: string) => {
    try {
      const st = statSync(file);
      parts.push(`${file}\t${st.size}\t${st.mtimeMs}\t${st.ctimeMs}`);
    } catch {
      parts.push(`${file}\t-`);
    }
  };
  stamp(path.join(root, PROJECT_FILE));
  const wikiRoot = safe(() => wikiRootFor(root, readProject(root)), null);
  if (wikiRoot) for (const page of ['plan.md', 'log.md']) stamp(path.join(wikiRoot, page));
  stamp(path.join(root, ACTIVITY_FILE));
  stamp(path.join(root, LEDGER_FILE));
  // a wait that starts or ends adds or removes its file there: whether the agent listens
  stamp(path.join(root, LISTEN_DIR));
  for (const rel of [BRIEF_FILE, SCENES_FILE, TARGETS_FILE, PLAY_DIR]) stamp(path.join(root, rel));
  // the newest few: Home shows the newest session that is no look review and the newest review, rarely further back
  for (const id of sessionIds(root).slice(0, 3)) {
    stamp(path.join(root, PLAY_DIR, id));
    stamp(path.join(root, PLAY_DIR, id, 'session.json'));
  }
  // a pause set or ended, a direction sent, read or answered: whether the build is on hold
  for (const rel of [HOLD_FILE, HOLD_ENDED_FILE]) stamp(path.join(root, rel));
  parts.push(playNotesStamp(root) ?? '-');
  // a picture the agent showed the owner (pixelriver home --show): a Shown row of So far
  stamp(path.join(root, SHOWN_FILE));
  const runs = path.join(root, '.pixelriver', 'playtest');
  stamp(runs);
  const newestRun = safe(() => readdirSync(runs).sort().at(-1), undefined);
  if (newestRun) stamp(path.join(runs, newestRun));
  // the recipe runs: a run that comes to wait on a pick or an approval appends to its log, and an answer is a choice file
  for (const file of runsStampFiles(root)) stamp(file);
  const home = safe(() => homePaths(ctx.home ?? pixelriverHome(ctx.env ?? process.env)), null);
  // every change of an interview replaces its file there: whether it is the owner's turn in Studio
  if (home) stamp(path.join(home.home, 'interviews'));
  const pending = home?.pendingDir;
  // each ticket by itself (its state changes in its own file), but never Home's own: a status line that keeps Home up
  // rewrites it on every refresh, and it holds nothing Home shows
  if (pending) for (const name of safe(() => readdirSync(pending).sort(), [])) if (!name.startsWith(`${PAGE_KIND}-`)) stamp(path.join(pending, name));
  return parts.join('\n');
}

/** Compute the data for `entry`; kept in it when done, dropped when the game folder does not read (the next request tries again). */
async function computeData(ctx: HomeCtx, root: string | null, entry: DataEntry): Promise<HomeValue> {
  try {
    if (!root) throw new Error('no project');
    // deps is the tests' seam: the page server's runPage call passes none (commands/page-server.mts:73), a test a
    // stand-in for homeData; nothing checks it
    const value = { data: await ((ctx.deps?.homeData as typeof homeData | undefined) ?? homeData)(root, { home: ctx.home, env: ctx.env, now: nowOf(ctx) }) };
    // kept only while nothing dropped it meanwhile (a review's send: what it wrote may be missing from this answer)
    if (ctx.state.data === entry) {
      entry.value = value;
      entry.at = Date.now();
    }
    return value;
  } catch {
    if (ctx.state.data === entry) ctx.state.data = null;
    return { trouble: 'cannot-read' };
  }
}

/**
 * The game's data as the page gets it: `{ data }`, or `{ trouble: 'cannot-read' }` when the game folder does not read.
 * Every request shares one computation: one in flight is awaited, never started again, and its answer serves every tab
 * for DATA_TTL_MS, then up to `maxAgeMs` (from when it was done) while the inputs' stamp is unchanged.
 */
async function loadData(ctx: HomeCtx, maxAgeMs: number = DATA_MAX_AGE_MS): Promise<HomeValue> {
  const root = gameRoot(ctx);
  const hit = ctx.state.data;
  if (hit) {
    if (!hit.value) return hit.promise;
    const age = Date.now() - hit.at;
    if (age < DATA_TTL_MS) return hit.value;
    if (age < maxAgeMs && hit.stamp === inputsStamp(ctx, root)) return hit.value;
  }
  // the stamp is taken before the reads, so a change while they run makes the next request compute again
  const entry: DataEntry = { promise: Promise.resolve({ trouble: 'cannot-read' }), value: null, at: 0, stamp: inputsStamp(ctx, root) };
  // in place before the computation starts, so a request that comes while it runs finds it
  ctx.state.data = entry;
  entry.promise = computeData(ctx, root, entry);
  return entry.promise;
}

type PictureData = { file: string; at: string; label?: string } | null | undefined;

/** The data without what only the server needs: a picture is named by its index (`f/0`, `f/1`), never by its path. */
function forBrowser(data: Awaited<ReturnType<typeof homeData>>) {
  const pic = (p: PictureData) => (p ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'file')) : null);
  const versions = data.game.play.versions?.map(({ picture, ...v }) => ({ ...v, ...(picture ? { picture: { src: `f/${BUILD_FILE_BASE + v.n}?v=${encodeURIComponent(picture.at)}`, at: picture.at, w: picture.w, play: picture.play } } : {}) }));
  return { ...data, game: { ...data.game, target: pic(data.game.target), capture: pic(data.game.capture), play: { ...data.game.play, ...(versions ? { versions } : {}) } } };
}

/** How a press that started Play goes: `{ state: 'opening'|'failed' }`, or null when none is on its way. */
function launchOf(ctx: HomeCtx) {
  const l = ctx.state.launch;
  if (!l || l.state === 'opened') return null;
  if (l.state === 'opening' && !launching(ctx.state)) return null;
  return { state: l.state };
}

/** What `api/home` and the page's data block hold (a page drawn anew takes data at most DATA_TTL_MS old). */
async function payload(ctx: HomeCtx, version: string | null = null, maxAgeMs: number = DATA_MAX_AGE_MS) {
  const now = nowOf(ctx).toISOString();
  const got = await loadData(ctx, maxAgeMs);
  const launch = launchOf(ctx);
  if (got.trouble) return { trouble: got.trouble, now, launch };
  if (version && version === got.data.version) return { same: true, now, launch };
  return { home: forBrowser(got.data), now, launch };
}

/**
 * Start Play for the game: `pixelriver play` as a detached child of the page server (never killed by a process id).
 * A window that waits on a checkpoint question opens on that question again. Refused, with the reason Play gives,
 * for a hands-off or unattended project and for a game that does not run in the Play window.
 */
function playAction(ctx: HomeCtx, form: URLSearchParams) {
  const object = form.get('object');
  const version = form.get('version');
  const root = gameRoot(ctx);
  const env = ctx.env ?? process.env;
  const project = root ? safe(() => readProject(root), null) : null;
  if (!root || !project) return { ok: false, error: CANNOT_READ };
  if (object !== null && !gameCatalog(root, { media: false }).objects.some((item) => item.id === object)) {
    return { ok: false, error: 'This object is no longer available. Refresh Workshop.' };
  }
  // a hands-off build only where the user gave that yes on this machine (machine-record.mts)
  if (grantedProject(root, project, { env })?.handsOff === true) return { ok: false, error: 'Play is off in a hands-off build.' };
  const nobody = unattendedReason(env);
  if (nobody) return { ok: false, error: `Play is off: an unattended run (${nobody}) has nobody to play the game.` };
  if (!isViteProject(root)) return { ok: false, error: 'This game does not run in the Play window. Your agent has its address.' };
  const session = newestPlay(root);
  const expected = form.get('historyKey');
  if (expected !== null && (!session || historyKey(session) !== expected)) {
    return { ok: false, error: 'The build changed. Reopen history to check the current build.' };
  }
  if (form.get('action') === 'history-restore') {
    const changed = { ok: false, error: 'Build history changed. Check the current build.' };
    if (!expected || !session?.build || session.building || object) return changed;
    const copy = playableBuilds(root, session).find((v) => String(v.n) === version);
    if (!copy || copy.n === session.build.n) return changed;
    ctx.state.data = null;
    try {
      const out = startRebuild(root, session.id, { env, restore: copy.n });
      return out.ok && out.already ? changed : out;
    } catch {
      return { ok: false, error: 'Could not save this request. Check the Editor before retrying.' };
    }
  }
  if (version === null && session && !session.ended && (session.building || session.buildError)) {
    return { ok: false, error: 'Wait for a successful build before opening Play.' };
  }
  if (launching(ctx.state)) return { ok: true, already: true };
  if (version !== null && (!expected || !session || session.building || object || !playableBuilds(root, session).some((b) => String(b.n) === version))) {
    return { ok: false, error: 'Build history changed. Choose an available version.' };
  }
  const cp = session?.checkpoint && typeof field(session.checkpoint, 'area') === 'string' && safe(() => checkpointOpen(root, session), true) ? session.checkpoint : null;
  const args = [CLI_PATH, 'play', ...(cp ? ['--checkpoint', cp.area, ...(typeof cp.setup === 'string' && cp.setup ? ['--setup', cp.setup] : [])] : []), '--cwd', root];
  const playEnv = object ? { ...env, PIXELRIVER_EDITOR_OBJECT: object } : version && session ? { ...env, PIXELRIVER_PLAY_SNAPSHOT: session.id + '/' + version } : env;
  return launchPlay(ctx, root, args, playEnv, launchTab(form.get('tab')));
}

/**
 * A direction, a pause or a resume for the build (steering.mts): the owner's word to the project, whatever Play window is
 * open or was. A draft written for a build (`historyKey`) is refused once Play plays another.
 */
function steerAction(ctx: HomeCtx, form: URLSearchParams) {
  const root = gameRoot(ctx);
  const project = root ? safe(() => readProject(root), null) : null;
  if (!root || !project) return { ok: false, error: CANNOT_READ };
  if (beforeBuild(root, project)) return { ok: false, error: 'The build has not started. Use New game.' };
  const nobody = unattendedReason(ctx.env ?? process.env);
  if (nobody) return { ok: false, error: `An unattended run (${nobody}) takes no directions.` };
  const session = newestPlay(root);
  const expected = form.get('historyKey');
  if (expected !== null && (!session || historyKey(session) !== expected)) return { ok: false, error: 'The build changed. Reopen history to check the current build.' };
  const text = form.get('text') ?? '';
  if (text.length > MAX_NOTE_TEXT) return { ok: false, error: 'Enter a short direction.' };
  ctx.state.data = null;
  try {
    return sendSteering(root, { mode: form.get('mode'), text, title: typeof project.title === 'string' ? project.title : null }, nowOf(ctx));
  } catch {
    return { ok: false, error: 'Could not save this request. Check the Editor before retrying.' };
  }
}

/**
 * Play latest (play-versions.mts): `pixelriver play --latest --kept <id>` as a detached child, in a hands-off build
 * too (the owner plays a kept version; the agent's working copy is never built). Refused in an unattended run, for a
 * game that does not run in the Play window, and for a version that is not ready.
 */
function latestAction(ctx: HomeCtx, form: URLSearchParams) {
  const root = gameRoot(ctx);
  const env = ctx.env ?? process.env;
  const project = root ? safe(() => readProject(root), null) : null;
  if (!root || !project) return { ok: false, error: CANNOT_READ };
  const nobody = unattendedReason(env);
  if (nobody) return { ok: false, error: `Play is off: an unattended run (${nobody}) has nobody to play the game.` };
  if (!isViteProject(root)) return { ok: false, error: 'This game does not run in the Play window. Your agent has its address.' };
  const want = form.get('version') || '';
  const all = readVersions(root);
  const v = want ? all.find((x) => x.id === want && isPlayable(root, x)) : newestPlayable(root, all);
  if (!v) return { ok: false, error: 'That version is not ready to play. Refresh Home.' };
  if (launching(ctx.state)) return { ok: true, already: true };
  return launchPlay(ctx, root, [CLI_PATH, 'play', '--latest', '--kept', v.id, '--cwd', root], env, launchTab(form.get('tab')));
}

/** Start `pixelriver <args>` for Play as a detached child of the page server, for the tab the press opened (./play-launch.mts). */
function launchPlay(ctx: HomeCtx, root: string, args: string[], env: Record<string, string | undefined>, tab: string | null) {
  try {
    // deps is the tests' seam: the page server's runPage call passes none (commands/page-server.mts), a test stand-ins
    // for node:child_process spawn and openBrowser; nothing checks them
    const { spawn, openBrowser: open } = (ctx.deps ?? {}) as { spawn?: LaunchSpawn; openBrowser?: Parameters<typeof startLaunch>[1]['open'] };
    startLaunch(ctx.state, { command: args, cwd: root, env, tab, ...(spawn ? { spawn } : {}), ...(open ? { open } : {}) });
  } catch {
    return { ok: false, error: 'Home could not start Play. Tell your agent: let me play.' };
  }
  ctx.state.data = null;
  return { ok: true };
}

/** A press on Play: `act` answers it, and the tab the press opened hears why when Home refused it. */
function pressPlay(ctx: HomeCtx, form: URLSearchParams, act: typeof playAction) {
  const out: { ok: boolean; error?: string; already?: boolean } = act(ctx, form);
  const tab = launchTab(form.get('tab'));
  if (tab && (!out.ok || out.already)) ctx.state.refused = { tab, error: out.already ? 'Play is opening in another tab.' : out.error ?? '' };
  return out;
}

/** What the bench's note kit needs: the marks' inks and a note's limits (Play's). */
const NOTE_SHELL = Object.freeze({ ink: MARK_INK, limits: Object.freeze({ text: MAX_NOTE_TEXT, name: MAX_NOTE_NAME, items: MAX_NOTE_ITEMS, penPoints: MAX_PEN_POINTS }) });

/**
 * The Home page for a game: the shell, the data and the app. `data` is `{ home | trouble, now, launch }` (what
 * `api/home` answers); the app draws it.
 */
export function renderHomePage({ title, data, token, nonce, pollMs = POLL_MS }: { title: string; data: Record<string, any>; token: string; nonce?: string; pollMs?: number }) {
  const count = data.home?.turns?.length ?? 0;
  const body = [
    KIT_CSS,
    PAGE_CSS,
    reviewStyles(),
    WIKI_CSS,
    WIKI_MEDIA_CSS,
    WIKI_ASK_CSS,
    WORKSHOP_CSS,
    WORKSHOP_LOOK_CSS,
    NOTES_PANEL_CSS,
    BENCH_CSS,
    `<style>${MODE_BAR_CSS}${STUDIO_CSS}${GAME_BRIEF_CSS}${SOUND_CSS}${OBJECT_WORKSHOP_CSS}</style>`,
    '<div id="app" class="app home"></div>',
    '<div id="objects" hidden></div>',
    // a review shows here, in place of the page
    '<div id="review"></div>',
    // and the wiki here
    '<div id="wiki"></div>',
    // and the Workshop here
    `<div id="workshop" data-receipts="${escapeHtml(data.receipts || '')}" hidden></div>`,
    // the mark of the top bar: the app copies it in (it builds its DOM from text, never from markup)
    `<template id="pr-mark">${MARK_SVG(26)}</template>`,
    `<form method="post" id="send" hidden><input type="hidden" name="token" value="${escapeHtml(token)}"></form>`,
    `<noscript><p class="home-noscript">${NO_SCRIPT}</p></noscript>`,
    // shown when the app cannot start: never a blank tab
    '<div id="plain" class="plain"><p>Home could not start: reload the page, or tell your agent (the browser console says why).</p></div>',
    `<script type="application/json" id="pixelriver-data">${jsonForScript({ ...data, title, pollMs, trailShown: TRAIL_SHOWN, cannotRead: CANNOT_READ, grounds: SAMPLE_GROUNDS, noteShell: NOTE_SHELL })}</script>`,
    // the app gets the review kit, the reviews and the parts they build with, and the wiki's viewer (its shell, its
    // media and its asking modules), all as source text, under the nonce
    nonce ? `<script nonce="${escapeHtml(nonce)}">(${homeApp.toString()})(${KIT_SCRIPT}, ${reviewScriptArgs()}, { view: ${wikiView.toString()}, media: ${wikiMedia.toString()}, ask: ${wikiAsk.toString()} }, { view: ${workshopView.toString()}, logic: ${workshopLogic.toString()}, dock: ${workshopDock.toString()}, runs: ${workshopRuns.toString()}, runsLogic: ${workshopRunsLogic.toString()}, look: ${workshopLook.toString()}, artViewer: ${artViewer.toString()}, colourKit: ${colourKit.toString()}, bench: ${benchView.toString()}, benchLogic: ${benchLogic.toString()}, benchPanel: ${benchPanel.toString()}, notesPanel: ${notesPanel.toString()}, benchCreate: ${benchCreate.toString()}, createLogic: ${createLogic.toString()}, clip: { clipPlayer: ${clipPlayer.toString()}, clipFrameAt: ${clipFrameAt.toString()}, clipFrameRect: ${clipFrameRect.toString()}, clipEnded: ${clipEnded.toString()} } }, { bar: ${modeBar.toString()}, studio: ${studio.toString()}, newGame: ((gameSound, styleUiButton) => ${newGame.toString()})((${interviewSound.toString()})().mount, ${styleUiButton.toString()}), gameBriefKit: ${gameBriefKit.toString()}, objects: ${objectWorkshop.toString()}, impact: ${objectImpact.toString()} });</script>` : '',
  ];
  // the theme the address needs, set before anything is drawn: the app above comes last and is large
  const head = nonce ? `<script nonce="${escapeHtml(nonce)}">(${homeFirstTheme.toString()})();</script>` : '';
  return htmlPage({ title: `${count ? `(${count}) ` : ''}${title}`, layout: 'app', head, body: body.filter(Boolean).join('\n') });
}

/** The page kind: see the comment at the top of this file. */
export const homePageKind: Readonly<PageKindSpec<HomeState>> = Object.freeze({
  scripts: true,
  reopenable: true,
  // the game's own port: the plain address a command prints stays the same from one Home to the next
  stablePort: true,
  // a picture's address carries when it was written, so a new one is fetched and an old one is kept
  cacheFiles: true,
  viewer: true,
  rootRedirect: true,
  noSession: NO_SESSION,
  idleMs: HOME_IDLE_MS,
  maxMs: HOME_MAX_MS,
  // a review's note carries its picture
  maxBodyBytes: REVIEW_MAX_BODY,
  doneMessage: () => ({ title: 'Home has stopped', text: 'Request a new Home link in Agent Chat.', tone: 'closed' }),
  prepare(ctx: PagePrepareCtx<HomeState>) {
    if (!gameRoot(ctx)) throw Object.assign(new Error('Home needs a PixelRiver project (no pixelriver/project.json here)'), { code: 'not-a-project' });
  },
  modules: () => ({ 'three-viewer.mjs': THREE_VIEWER }),
  async files(ctx: HomeCtx) {
    const root = gameRoot(ctx);
    if (!root) return [];
    // the pictures the page was told about: the newest data a request computed, or the computation in flight. A picture,
    // or each range request of an audio or video review, never starts a computation of its own while one is kept
    const kept = ctx.state.data;
    const got = kept ? kept.value ?? (await kept.promise) : await loadData(ctx);
    // the page's own two pictures, then the reviews' files at the indices their data names, then the wiki's media
    const list = safe(() => reviewFiles(root, ctx), []);
    ctx.state.briefFiles?.forEach((file, i) => { list[i] = file; });
    const own = got.data ? [got.data.game.target, got.data.game.capture] : [];
    for (let i = 0; i < REVIEW_FILES_FROM; i++) list[i] = own[i] ? path.resolve(root, own[i]!.file) : null;
    for (const v of got.data?.game.play.versions ?? []) if (v.picture) list[BUILD_FILE_BASE + v.n] = path.resolve(root, v.picture.file);
    // the Workshop's pictures: kept takes and shipped results of this game, at the indices its data named
    return addWorkshopFiles(addWikiFiles(list, ctx.state), root);
  },
  async api(name: string, query: URLSearchParams, ctx: HomeCtx) {
    // the tab a press on Play opened: it shows no Home, so it marks none
    if (name === 'launch') return launchAnswer(ctx.state, query.get('id'));
    // a tab is open, whatever part of Home it shows (a review, the Workshop, the wiki polls its own name): the Stop hook,
    // pixelriver turn wait and the link a command prints read it (listening.mts) and keep a wait listening for it
    const asker = gameRoot(ctx);
    if (asker) markHomeTab(asker);
    // the owner clicked or typed in the tab since its last poll (home-page.page.mjs): only a used tab holds a turn's end
    if (asker && query.get('used') === '1') markHomeUsed(asker);
    // a version waits to be built and no job runs (one killed with the command that started it): start one, at most
    // every VERSION_JOB_EVERY_MS
    if (asker && name === 'home' && Date.now() - (ctx.state.versionJobAt ?? 0) > VERSION_JOB_EVERY_MS) {
      ctx.state.versionJobAt = Date.now();
      safe(() => startVersionJob(asker, { env: ctx.env ?? process.env, ...(typeof ctx.deps?.spawnJob === 'function' ? { spawn: ctx.deps.spawnJob as SpawnJob } : {}) }), false);
    }
    if (name === 'style-ui') return previewStyleUi(ctx, query.get('id'));
    if (name === 'game-brief') {
      const current = gameBrief(asker);
      const gallery = safe(() => briefLooks(ctx), { pictures: [], files: [] });
      ctx.state.briefFiles = gallery.files;
      const project = !current.editable && asker ? safe(() => readProject(asker), null) : null;
      const round = current.editable ? ownerRound(asker, ctx) : null;
      const started = !!asker && project?.mode === 'new' && !beforeBuild(asker, project);
      return { ...current, looks: gallery.pictures, interview: round && { ...round, ...(round.lapsed ? { heard: agentHears(asker, 'interview', nowOf(ctx)) } : {}) },
        ...(started ? { started } : {}), ...(current.editable && current.fields ? { modelPlan: modelPlan(current.fields) } : {}) };
    }
    if (name === 'interview-chat') return {
      conversation: interviewConversation(asker, ctx),
      listening: Boolean(asker && listensFor(asker, 'interview')),
    };
    if (name === 'interview-art') return interviewArt(gameBrief(asker).editable ? asker : null, query, ctx);
    if (name === 'interview-services') return interviewServices(asker, ctx);
    if (name === 'interview-settings' && asker) return { mode: readInterviewMode(ctx.home), openHome: readOpenHomeAtStart(ctx.home) };
    if (name === 'interview-pictures' && asker) return pictureSettings(asker, ctx);
    if (name === 'editor-note' && asker) {
      const [id, n, rev, extra] = (query.get('note') || '').split('.');
      if (!SESSION_ID_RE.test(id) || !/^[1-9]\d{0,2}$/.test(n) || extra !== undefined) return { missing: true };
      const note = readNote(asker, id, Number(n));
      const entity = field(field(note?.subject, 'object'), 'id');
      const object = gameCatalog(asker, { media: false }).objects.find((o) => o.id === query.get('object'));
      if (!object || !note || note.deleted || String(note.rev) !== rev || typeof entity !== 'string'
        || ((object.entity ?? object.id) !== entity && !object.instances?.includes(entity))) return { missing: true };
      const words = note.items.map((it) => it?.text).filter((text) => typeof text === 'string' && text).join(' ');
      return { text: 'Editor note ' + n + ' on ' + entity + ' · ' + (words || note.name) };
    }
    if (name === 'objects') {
      const catalog = gameCatalog(asker);
      if (asker) catalog.look = artReferences(asker, catalog);
      return catalog;
    }
    if (name === 'review') {
      const root = gameRoot(ctx);
      // a review no kind knows answers `none`: the page goes back to Home
      const packet = root ? await reviewData(root, query.get('id') ?? '', { version: query.get('v'), ctx }) : null;
      if (packet?.review?.kind === 'styles' && packet.review.status === 'pending' && gameBrief(root).editable) {
        const round = interview(root, ctx);
        packet.review.customStyle = !round || round.state === 'pending' && !round.plan.review;
      }
      return packet || { none: true };
    }
    // the Workshop's Library, a thing, a run's dock, compare and the shelf
    const workshop = await workshopApi(gameRoot(ctx), name, query, ctx.state, { env: ctx.env ?? process.env, now: nowOf(ctx) });
    if (workshop !== undefined) return workshop;
    // the wiki's index, a page and a search (undefined for any other name)
    const wiki = wikiApi(gameRoot(ctx), name, query, ctx.state, nowOf(ctx));
    if (wiki !== undefined) return wiki;
    if (name !== 'home') return undefined;
    return payload(ctx, query.get('v'));
  },
  async render(ctx: HomeCtx) {
    const root = gameRoot(ctx);
    const wait = launchTab(ctx.query?.get('play'));
    if (wait) {
      const named = root ? safe(() => readProject(root)?.title, null) : null;
      return renderPlayWait({ game: typeof named === 'string' && named ? named : 'Your game', id: wait, nonce: ctx.nonce });
    }
    // a page drawn anew (a reload) shows what is there now
    const data = await payload(ctx, null, DATA_TTL_MS);
    const title = data.home?.title ?? (root ? path.basename(root) : 'Home');
    // A build can start during the 1.5 s cache window. Recheck before routing an old interview address.
    if (data.home?.interviewOpen && root) data.home.interviewOpen = safe(() => beforeBuild(root, readProject(root)), false);
    // deps is the tests' seam: the page server's runPage call passes none (commands/page-server.mts:73), a test a
    // number of ms for pollMs; nothing checks it
    return renderHomePage({ title, data: { ...data, receipts: root ? workshopOrigin(root, ctx.state) : null }, token: ctx.token, nonce: ctx.nonce, pollMs: ctx.deps?.pollMs as number | undefined });
  },
  async onSubmit(form: URLSearchParams, ctx: HomeCtx) {
    // a send comes from an open tab too, and is use
    const asker = gameRoot(ctx);
    if (asker) {
      markHomeTab(asker);
      markHomeUsed(asker);
    }
    if (form.get('review-kind')) {
      const root = gameRoot(ctx);
      if (!root) return { json: { ok: false, error: CANNOT_READ } };
      const out = await reviewSubmit(form, root, ctx);
      // what a review's send wrote (a mark, the round) shows in Home's rows with the next answer
      ctx.state.data = null;
      return out ?? { json: { ok: false, error: 'Unknown action.' } };
    }
    if (form.get('action') === 'game-brief') return { json: sendInterview(asker, form, saveGameBrief, ctx) };
    if (form.get('action') === 'interview-chat') return { json: interviewChat(asker, form, ctx) };
    if (form.get('action') === 'interview-upload' || form.get('action') === 'interview-generate') {
      return { json: await interviewArtAction(gameBrief(asker).editable ? asker : null, form, ctx) };
    }
    if (['interview-seen', 'interview-settings', 'home-open-setting', 'interview-pictures', 'interview-connect'].includes(form.get('action') ?? '')) {
      return { json: await interviewAction(asker, form, ctx) };
    }
    if (['open-play', 'history-restore'].includes(form.get('action') || '')) return { json: pressPlay(ctx, form, playAction) };
    if (form.get('action') === 'steer') return { json: steerAction(ctx, form) };
    if (form.get('action') === 'open-latest') return { json: pressPlay(ctx, form, latestAction) };
    // a run request in the Workshop, and its take-back
    const workshop = workshopSubmit(form, gameRoot(ctx), ctx.state, nowOf(ctx));
    if (workshop) {
      ctx.state.data = null;
      return workshop;
    }
    // the owner's set-aside of what the agent approved, from the Workshop
    const aside = workshopSetAside(form, gameRoot(ctx), ctx.state);
    if (aside) {
      ctx.state.data = null;
      return aside;
    }
    // an edit request on the wiki, its withdrawal, an answer to the agent's question
    const wiki = wikiSubmit(form, gameRoot(ctx), ctx.state, nowOf(ctx));
    if (wiki) {
      ctx.state.data = null;
      dropWikiCache(ctx.state);
      return wiki;
    }
    return { json: { ok: false, error: 'Unknown action.' } };
  },
});

registerPageKind(PAGE_KIND, homePageKind);
