// The `play` page kind: the Play window of `pixelriver play` (./commands/play.mts; its store and builds: ./play.mts).
// The game's frozen playtest-mode build runs in the window's frame on the same origin (the page server serves it at the
// origin root: `game` in services/pages.mts), so the window reads the game directly: its canvas for a snapshot,
// window.__playtest for pause and the moment (clock, state, events), its console, and the files it has loaded. The
// player snaps a frame, marks it up (box, pen, pin; change or keep, each with a note), tags it and sends a note; each
// note is saved at once for `pixelriver play wait`. The window asks `api/live` for the agent's replies, a rebuild in
// progress and whether the game's Home page runs, and `api/files` for the Files tab; "Reload with fixes" makes the
// next build. The side panel has three tabs: Notes (with the checkpoint's question as a card at its top, and a field
// to answer in under a note the agent asked about), Tweaks (the game's knobs and things: ./play-editor.mts, shown only
// while the game declares some with defineKnobs / defineEditor) and Files. A connected controller shows as a chip in
// the top bar. In Edit mode a click on an object opens its menu (./play-editor.mts): where it shows is the owner's
// choice, saved by action "pref" (./play.mts writePlayPref) and sent back with the project's default in `api/live`;
// "Note about this" in that menu (or F2 with an object selected) starts a note with a pin on the object and the object
// as its subject. The note editor, the marks and the note cards are the note kit's (./note-kit.mts), which a review in
// the Home page uses too. The window is laid out on the review kit's shell (./review-kit.mts): the night top bar with
// the mark, the game's name and the pills (Live, the build, Paused), the tools row, the stage (toasts sit on it) and
// the side panel.
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  autoNameText, buildFiles, currentBuildDir, deleteNote, editorNoteInput, keptInVersionNote, parseEditorPayload, readPanelFiles, servedBuildDirs, listNotes, MAX_NOTE_ITEMS, MAX_NOTE_NAME, MAX_NOTE_TEXT, NOTE_TAGS, noteAnswers, notePoints, parseDeviceForm, parseEditForm, parseNoteForm, parseVerdictForm,
  projectObjectMenu, readNote, readPlayPrefs, sameEdit, readSession, SESSION_ID_RE, sessionDir, startRebuild, updateNote, updateSession, checkpointAnswers, writeAnswer, writeDeviceCheck, writeEditorFiles, writeJsonAtomic, writeNote, writePlayPref, writeWindowVerdict,
} from './play.mts';
import { latestBuild, newestPlayable, versionLabel } from './play-versions.mts';
import { owedSince, playableBuilds, rememberBuildFrame, steeringMode } from './play.mts';
import { steeringOf } from './steering.mts';
import { homeAlive } from './home-link.mts';
import { gameCatalog } from './game-objects.mts';
import { MODE_BAR_CSS, modeBar } from './mode-bar.mts';
import { CAMERA_CSS, cameraTools } from './play-camera.mts';
import { parseRecordingField } from './play-recording.mts';
import { listensFor, watchAlive } from './listening.mts';
import { reachOf, readActivity } from './activity.mts';
import { NIGHT, NOTE_CSS, noteKit, noteSummary } from './note-kit.mts';
import { NOTES_PANEL_CSS, notesPanel } from './notes-panel.mts';
import { isReviewSession, MARK_INK } from './play-review.mts';
import { modelKit } from './review-media.mts';
import { EDITOR_CSS, GIZMO_SCRIPT, MENU_GEO_SCRIPT, editorApp } from './play-editor.mts';
import { isoDateTime } from './dates.mts';
import { SOUND_KEY } from './game-sound.mts';
import { field, isRecord } from './guards.mts';
import { CLI_ROOT } from './paths.mts';
import { findProjectRoot, readProject } from './project.mts';
import { jsonForScript, KIT_CSS, KIT_SCRIPT } from './review-kit.mts';
import { brandFooter, brandHeader, CHECKER, MARK_SVG } from './ui-kit.mts';
import { captureGamePage } from './play-capture.mts';
import { escapeHtml, htmlPage, readTicketResult, registerPageKind, renderMessagePage } from './services/pages.mts';
import { MAX_PEN_POINTS } from './targets.mts';
import { VIEWPORTS } from './viewports.mts';
import { playApp } from './play-page.page.mjs';
import type { buildForPlay, BuildFile, PlayNote, PlaySession } from './play.mts';
import type { RoledFile } from './file-roles.mts';
import type { AutoNameTextFn } from './review-page.page.mjs';
import type { PageKindCtx, PagePrepareCtx } from './services/pages.mts';

/**
 * The window's namer as the page code types it (AutoNameTextFn, review-page.page.d.mts) is play.mts autoNameText, which
 * the page gets as source text: a check of the types only, erased at runtime.
 */
type Pin<T extends true> = T;
type _AutoName = Pin<typeof autoNameText extends AutoNameTextFn ? true : false>;

export const PAGE_KIND = 'play';
/** The 3D viewer's module (three.js r187, bundled: vendor/three-viewer/README.md). */
const THREE_VIEWER = path.join(CLI_ROOT, 'vendor', 'three-viewer', 'three-viewer.mjs');
/**
 * A send's form: a note carries its frame as a PNG data URL (the window sends at most 14,000,000 base64 characters,
 * and play.mts keeps a frame of at most MAX_FRAME_BYTES), plus form encoding; and its input recording, a trace of at
 * most 2 MB whose JSON form encoding can make three times as long: room for both, so a large frame never costs a note
 * its recording, nor a full recording the note.
 */
const MAX_FORM_BYTES = (16 + 7) * 1024 * 1024;
/** The Files tab of a build, made once per build (`<session>:<build n>`). */
const filesCache = new Map<string, { files: RoledFile<BuildFile>[]; truncated: boolean }>();
/**
 * The page's files list per session (every file request asks for it): kept while the notes folder is unchanged, and
 * dropped on every send of the window (a note written or edited), so a burst of frame requests reads the notes once.
 */
const pageFilesCache = new Map();
function pageFilesKey(v: PlayView) {
  const dir = sessionDir(v.root, v.session.id);
  // the size too: two writes within one tick of a coarse file-system clock (HFS+, exFAT) still change the key
  const m = (p: string) => {
    try {
      const st = statSync(p);
      return `${st.mtimeMs}/${st.size}`;
    } catch {
      return 0;
    }
  };
  return String(m(path.join(dir, 'notes')));
}

/**
 * The file in a session's folder that its page server rewrites every BEAT_MS while it serves the window
 * (`{ at, pid }`): a beat that stopped long ago means the server is gone, whatever its ticket still says.
 */
export const BEAT_FILE = 'beat.json';
export const BEAT_MS = 15_000;

/**
 * Write the session's beat now and then every `ms`, until the page's ticket is no longer the pending one this server
 * started with (the page ended or a newer one replaced it) or the session's folder is gone. The timer never keeps the
 * process alive.
 * @returns stops the beat
 */
function startBeat({ home, name, root, id, ms = BEAT_MS }: { home: string; name: string; root: string; id: string; ms?: number }): () => void {
  const file = path.join(sessionDir(root, id), BEAT_FILE);
  const beat = () => writeJsonAtomic(file, { at: isoDateTime(), pid: process.pid });
  const mine = readTicketResult(home, PAGE_KIND, name).ticket?.id;
  beat();
  const timer = setInterval(() => {
    const t = readTicketResult(home, PAGE_KIND, name);
    const over = !t.error && (!t.ticket || t.ticket.id !== mine || t.ticket.state !== 'pending');
    if (over || !existsSync(path.dirname(file))) return clearInterval(timer);
    try {
      beat();
    } catch {
      // a write that failed (a scanner holding the file): the next beat writes it
    }
  }, ms);
  timer.unref();
  return () => clearInterval(timer);
}

/** What the play page keeps for its life (ctx.state): the stop of the beat that prepare started. */
type EditReceipt = { ok: true; files: ReturnType<typeof writeEditorFiles>; note: ReturnType<typeof windowNote> | null };
type PlayState = { stopBeat?: () => void; preview?: number; edits?: Map<string, EditReceipt> };
/** The ctx a play page's functions get: prepare's (no token yet), or the one render, onSubmit, files, api and game get. */
type PlayCtx = PagePrepareCtx<PlayState> | PageKindCtx<PlayState>;
/** A page's session as pageView reads it: the game's folder and the session. */
type PlayView = NonNullable<ReturnType<typeof pageView>>;

/** The session a page is for (from its flags and cwd), read fresh; null when it is gone. */
function pageView(ctx: PlayCtx) {
  try {
    const root = findProjectRoot(ctx.cwd ?? process.cwd());
    const id = ctx.flags?.session;
    if (typeof id !== 'string' || !SESSION_ID_RE.test(id)) return null;
    const session = readSession(root, id);
    // a look review's session has no game: it is no window (the Home page shows it)
    return session && !isReviewSession(session) ? { root, session } : null;
  } catch {
    return null;
  }
}

/**
 * What the window shows of the session: its build, a rebuild in progress or its error, and whether it ended. A Play
 * latest session names the version it plays (`version`), and a newer playable one (`newer`), which its reload loads.
 */
function sessionSummary(session: PlaySession, root: string | null = null) {
  const version = field(session.build, 'version');
  const newest = session.latest === true && root ? newestPlayable(root) : null;
  return {
    latest: session.latest === true,
    version: isRecord(version) && typeof version.label === 'string' ? { id: String(version.id), label: version.label, at: typeof version.at === 'string' ? version.at : null } : null,
    newer: newest && (!isRecord(version) || newest.id !== version.id) ? { id: newest.id, label: versionLabel(newest), between: newest.kind === 'between' } : null,
    id: session.id,
    title: session.title ?? null,
    seed: Number.isSafeInteger(session.seed) ? session.seed : null,
    build: session.build ? { n: field(session.build, 'n'), builtAt: field(session.build, 'builtAt'), ms: field(session.build, 'ms'), reused: field(session.build, 'reused') } : null,
    building: session.building ?? null,
    buildError: session.buildError ?? null,
    unchanged: session.unchanged ?? null,
    ended: session.ended ?? null,
    checkpoint: session.checkpoint ? { area: field(session.checkpoint, 'area'), question: field(session.checkpoint, 'question'), inject: field(session.checkpoint, 'inject') ?? null } : null,
  };
}

/**
 * A note as the window lists it: the note kit's summary of its points, the player's answers to the agent's question
 * apart (`answers`: `{ text, at }` each, shown in the thread), and the build it was sent on.
 */
function windowNote(note: PlayNote) {
  const build = field(note.context, 'build');
  const steer = steeringMode(note);
  return {
    ...noteSummary({ ...note, items: notePoints(note) }),
    ...(steer ? { steer } : {}),
    status: note.status,
    // picked up by a wait with no word from the agent since: when (the window counts it as unheard while nothing listens)
    owedSince: ((at) => (at === null ? null : new Date(at).toISOString()))(owedSince(note)),
    answers: noteAnswers(note).map((a) => ({ text: a.text ?? '', at: a.at ?? null })),
    build: Number.isSafeInteger(build) ? build : null,
  };
}

/** How long an answer about the game's Home page is used before it is asked again. */
const HOME_CHECK_MS = 10_000;
/** Per game folder: `{ at, port, asking }`, what the last ask of `homeAlive` said. */
const homeSeen = new Map();
/**
 * The plain address of the game's Home page while its server runs, else null: the base for Studio and Workshop. It
 * holds no token (the page opens only in a browser that already has Home's session). The answer is the last ask's;
 * a new one is made in the background at most every HOME_CHECK_MS, so a poll never waits on it.
 */
function homeAddress(ctx: PlayCtx, root: string) {
  const hit = homeSeen.get(root) ?? { at: 0, port: null, asking: false };
  homeSeen.set(root, hit);
  if (!hit.asking && Date.now() - hit.at >= HOME_CHECK_MS) {
    hit.asking = true;
    const ask = typeof ctx.deps?.homeAlive === 'function' ? ctx.deps.homeAlive : homeAlive;
    Promise.resolve()
      .then(() => ask(ctx.home, root))
      .then((a: unknown) => {
        const port = field(a, 'port');
        hit.port = field(a, 'running') === true && typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535 ? port : null;
      }, () => { hit.port = null; })
      .finally(() => {
        hit.at = Date.now();
        hit.asking = false;
      });
  }
  return hit.port ? `http://127.0.0.1:${hit.port}/` : null;
}

/**
 * Where an object's menu shows in Edit mode, as the window needs it: `own`, the owner's choice on this computer
 * (.pixelriver/play/prefs.json), and `project`, the default the agent set (pixelriver/project.json play.objectMenu);
 * each a place or null.
 */
function windowPrefs(root: string) {
  let project = null;
  try {
    project = projectObjectMenu(readProject(root));
  } catch {
    // an unreadable project file names no default
  }
  return { objectMenu: { own: readPlayPrefs(root).objectMenu?.value ?? null, project } };
}

// Poll only the catalog index. Count direct links once per edge and leave the full graph and media in Workshop.
function editorObjects(root: string) {
  const { objects } = gameCatalog(root, { media: false });
  const users = new Map<string, number>();
  for (const source of objects) {
    for (const use of source.uses ?? []) users.set(use.object, (users.get(use.object) ?? 0) + 1);
  }
  return objects.map(({ id, name, type, entity, instances, views, uses, comparison }) => ({
    id, name, type, entity: entity ?? id, instances, views: views.map((view) => ({ id: view.id, kind: view.kind })),
    inputs: uses?.length, users: users.get(id), comparison,
  }));
}

const live = (view: PlayView, ctx: PageKindCtx<PlayState> | null, listening = listensFor(view.root, 'play')) => ({
  session: { ...sessionSummary(view.session, view.root), preview: ctx?.state.preview ?? null,
    versions: playableBuilds(view.root, view.session).map(({ n, builtAt, restored, request, changes }) =>
      ({ n, builtAt, restored, request, changes: Array.isArray(changes) ? changes.slice(0, 30) : undefined })) },
  prefs: windowPrefs(view.root),
  notes: listNotes(view.root, view.session.id).map(windowNote),
  verdicts: checkpointAnswers(view.root, view.session).map(windowVerdict),
  home: ctx?.home ? homeAddress(ctx, view.root) : null,
  objects: editorObjects(view.root),
  // a pixelriver play wait or turn wait runs (listening.mts): a note reaches the agent as it is sent
  listening,
  // else how it does (activity.mts reachOf): when the step the agent is on ends, by waking it, after the owner answers
  // its prompt, or once the owner tells it in its chat
  reach: reachOf({ listening, watch: watchAlive(view.root), activity: readActivity(view.root) }),
  // where the build stands for the owner, asked for here, in the other window or in Home (steering.mts)
  steer: steeringOf(view.root).state,
});

/** The owner's answer to the checkpoint as the window shows it, with the agent's words on it. */
const windowVerdict = (x: Record<string, unknown>) => ({ n: x.n, verdict: x.verdict, words: x.words, at: x.at, area: x.area, build: x.build ?? null, reply: typeof field(x.reply, 'say') === 'string' ? field(x.reply, 'say') : null });

function pageData(view: PlayView, ctx: PageKindCtx<PlayState> | null) {
  const data = live(view, ctx);
  const requested = ctx?.env?.PIXELRIVER_EDITOR_OBJECT;
  return {
    ...data,
    // A launch from Workshop requests a selection. Only the catalog can map it to a game entity.
    inspect: data.objects.find((object) => object.id === requested)?.id ?? null,
    game: view.session.title ?? null,
    // which game's window this is: two games may share an address, and a note kept in the browser is one game's
    page: ctx?.name ?? null,
    sizes: [{ id: 'fit', label: 'Fit', short: 'Fit' }, ...VIEWPORTS.filter((v) => v.id !== 'small').map((v) => ({ id: v.id, label: v.label, short: v.id === 'desktop' ? 'Desktop' : v.orientation === 'portrait' ? 'Portrait' : 'Landscape', w: v.width, h: v.height }))],
    tags: NOTE_TAGS,
    limits: { text: MAX_NOTE_TEXT, name: MAX_NOTE_NAME, items: MAX_NOTE_ITEMS, penPoints: MAX_PEN_POINTS },
    ink: MARK_INK,
    // where Mute is kept in this browser: the game page's first script reads it too (game-sound.mts)
    soundKey: SOUND_KEY,
  };
}

const PAGE_CSS = `<style>
/* the window is the kit's shell: the top bar, the tools row, a row for a build that failed, the stage, and the side
   panel (no strip, no action row) */
.app.play{position:relative;--strip-w:0px;--session-h:44px;--top-h:calc(var(--pr-top,0px) + var(--session-h));height:calc(100dvh - var(--pr-bottom,0px));grid-template-rows:var(--top-h) var(--tools-h) auto minmax(0,1fr) auto;grid-template-areas:"top top top" "strip tools panel" "strip err panel" "strip stage panel" "strip act panel";background:var(--chrome);color:var(--text);font-size:var(--fs-ui);line-height:1.45}
.stage-wrap{display:contents}
.app.play .insp{grid-area:panel;border-left:0;box-shadow:inset 1px 0 0 var(--line)}
.app.play.inspector-off{--panel-w:0px}
.app.play.inspector-off .shell-panel{display:none}
.play-proposal{margin-top:8px;display:grid;gap:9px;padding:11px;background:color-mix(in srgb,var(--accent) 8%,var(--surface));border:1px solid color-mix(in srgb,var(--accent) 36%,var(--line));border-radius:var(--r-lg)}
.play-proposal strong,.proposal-value,.proposal-actions{display:flex;gap:6px;align-items:center}
.proposal-line{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.proposal-line span:first-child{flex:1;min-width:50px}
.proposal-value{color:var(--muted)}
.proposal-value:last-child{color:var(--text);font-weight:600}
.proposal-value i{width:14px;height:14px;border-radius:50%;border:1px solid var(--line)}
.proposal-actions{justify-content:flex-end;flex-wrap:wrap}
.version-open{font:inherit;cursor:pointer}
.top .steer-open .ic{color:var(--bar-live)}
.top .steer-open[data-queued] .ic{color:var(--edt)}
.steer-sheet .sheet-body{display:flex;flex-direction:column;gap:12px;padding-top:16px}
.steer-sheet .sheet-body>*{flex:none}
.steer-context,.steer-meta,.steer-actions,.steer-types,.steer-heading{display:flex;align-items:center;gap:8px}
.steer-context,.steer-actions{flex-wrap:wrap}
.steer-target,.steer-build{display:flex;align-items:center;gap:6px;border-radius:var(--r-md);font-size:var(--fs-small);padding:5px 9px;background:var(--accent-soft);color:var(--accent-text)}
.steer-target{cursor:pointer;min-width:0;max-width:100%}
.steer-target span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.steer-build{background:var(--surface-2);color:var(--text)}
.steer-types{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:4px;border-radius:var(--r-lg);gap:4px;background:var(--well)}
.steer-types label{position:relative;display:flex;align-items:center;gap:6px;justify-content:center;cursor:pointer;border-radius:var(--r-md);padding:8px 4px;font-weight:600}
.steer-types input{position:absolute;opacity:0;inset:0;cursor:pointer;width:100%;height:100%;margin:0}
.steer-types label:has(:checked){background:var(--accent-soft);color:var(--accent-text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.steer-types label:has(:focus-visible){outline:2px solid var(--focus);outline-offset:2px}
.steer-types label:has(:disabled){opacity:.5}
.steer-types input:disabled{cursor:not-allowed}
.steer-sheet textarea{width:100%;padding:10px 12px;min-height:80px;resize:vertical;border:1px solid var(--line-field);background:var(--well);color:var(--text);font:400 var(--fs-read)/1.45 var(--font-ui);border-radius:var(--r-md)}
.steer-sheet textarea::placeholder{color:var(--muted)}
.steer-sheet p,.steer-sheet ol{margin:0}
.steer-sheet p,.steer-meta{font-size:var(--fs-small);color:var(--muted)}
.steer-sheet .steer-error{color:var(--rej)}
.steer-actions{justify-content:space-between}
.steer-heading{justify-content:space-between;font-weight:600}
.steer-log{display:grid;gap:8px;list-style:none;padding:0;overflow-wrap:anywhere}
.steer-log li{padding-top:10px;border-top:1px solid var(--line)}
.steer-meta{margin-bottom:4px;flex-wrap:wrap}
.steer-meta b{color:var(--text)}
.steer-state{margin-left:auto;color:var(--acc)}
.steer-state.sent{color:var(--edt)}
@media(max-width:1080px){.top .steer-open .lbl-wide{display:none}}
@media(max-width:440px){.steer-types .ic{display:none}.steer-types label{font-size:var(--fs-small)}}
.version-open:hover{background:var(--raised)}
.play-history .sheet-body{display:grid;gap:12px;overflow:auto}
.version-row{display:flex;align-items:center;gap:12px;border-radius:var(--r-lg);padding:12px;border:1px solid var(--line)}
.version-row.current{background:var(--well);border-color:var(--accent-line)}
.version-row img,.version-placeholder{width:100px;aspect-ratio:16/9;border-radius:var(--r-md);object-fit:contain;background:var(--stage);display:grid;place-items:center;color:var(--muted)}
.version-title,.version-actions{display:grid;gap:5px}
.version-title{flex:1;min-width:0}
.version-title span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.version-title small,.version-info{color:var(--muted);font-size:var(--fs-ui);line-height:1.5}
@media(max-width:550px){.version-row{flex-wrap:wrap}.version-actions{display:flex;flex-wrap:wrap;width:100%}.version-row img,.version-placeholder{width:72px}}
.session-head .panel-toggle[aria-pressed=true]{background:var(--well);box-shadow:inset 0 0 0 1px var(--line);color:var(--text)}
@media(max-width:1080px){.session-head .panel-toggle .lbl-wide{display:none}}
.top{color-scheme:dark;${NIGHT}}
/* Keep the shared mode bar's stacking order inside this row so the full-window note can cover it. */
.app.play .top{display:block;padding:0;isolation:isolate}
.app.play .top::after{display:none}
.app.play .session-head{display:flex;align-items:center;justify-content:space-between;justify-self:stretch;gap:8px;height:var(--session-h);padding:0 14px 2px 18px}
.session-trail,.session-trail button{display:flex;align-items:center;gap:5px;min-width:0}
.session-trail[hidden]{display:none}
.session-trail{max-width:38%;font-size:var(--fs-small)}
.session-trail button{height:34px;padding:0 7px;border-radius:var(--r-md);color:inherit;cursor:pointer}
.session-trail button:hover{background:var(--bar-fill)}
.session-trail .session-object{font-weight:600;color:var(--bar-strong)}
.session-trail .session-object span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.session-trail .ic,.session-trail .session-scene{flex:none}
.session-trail .session-object .ic{color:var(--bar-live)}
.session-trail .session-links{flex:none;color:var(--bar-live);font-variant-numeric:tabular-nums}
.session-links span{color:var(--bar-strong)}
@media(max-width:960px){.session-links span{display:none}}
@media(max-width:440px){
 .session-trail:has(.session-links){gap:1px}
 .session-trail:has(.session-links) button{padding:0 4px}
 .session-trail:has(.session-links) .session-object .ic{display:none}
}
.session-head .btn,.session-head .icon-btn{height:32px;min-height:32px}
.pr-bar .pr-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* the title face is set a little tighter, as the kit sets its own headings */
.app.play .shead h2{letter-spacing:-.01em;word-spacing:-.2em}
.top-mid{display:flex;align-items:center;gap:var(--sp-2);min-width:0;overflow-x:auto;scrollbar-width:none}
.top-mid .pill{flex:none}
/* A tint under a rounded border builds up when the same thing is drawn again in its place (the window redraws its
   pills and cards as the session changes), so here the edge of a tinted pill or card is an inset shadow. */
.app.play .pill.k-acc,.app.play .pill.k-warn,.app.play .pill.k-rej,.app.play .pill.k-info,.app.play .pill.k-tgt{border:0;padding:0 10px}
.app.play .pill.k-acc{box-shadow:inset 0 0 0 1px var(--acc-line)}
.app.play .pill.k-warn{box-shadow:inset 0 0 0 1px var(--edt-line)}
.app.play .pill.k-rej{box-shadow:inset 0 0 0 1px var(--rej-line)}
.app.play .pill.k-info{box-shadow:inset 0 0 0 1px var(--info-line)}
.app.play .pill.k-tgt{box-shadow:inset 0 0 0 1px var(--tgt-line)}
.app.play .top .pill{height:26px;padding:0 11px}
.top .pill b{color:var(--text);font-weight:600}
.top .pill .kbd{height:18px;min-width:18px;margin-right:-4px}
.top .pill .spin{width:11px;height:11px}
.btn .count{min-width:20px;height:20px;padding:0 6px;border-radius:var(--r-pill);background:rgba(255,255,255,.22);font-size:var(--fs-micro);display:inline-flex;align-items:center;justify-content:center;font-variant-numeric:tabular-nums}
.btn:not(.btn-primary) .count{background:var(--surface-3)}
.lbl-narrow{display:none}
/* Controller appears in the session tools only while one is connected. */
.top .pad-chip{gap:6px;border-color:var(--bar-line)}
.top .pad-chip[aria-expanded="true"]{background:var(--bar-fill);color:var(--bar-strong)}
.top .pad-chip .ic{color:var(--bar-live)}
.padpop{position:absolute;top:calc(var(--top-h) + 6px);right:var(--sp-3);z-index:35;width:336px;max-width:calc(100% - 16px);max-height:calc(100% - var(--top-h) - 16px);overflow:auto;padding:var(--sp-3);border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--pop);animation:drop var(--t-base) var(--ease)}
.padpop[hidden]{display:none}
.padpop-head{display:flex;align-items:center;gap:var(--sp-2);margin-bottom:var(--sp-2)}
.padpop-head h2{flex:1 1 auto;font:700 var(--fs-read)/1.25 var(--font-brand);letter-spacing:-.01em}
.padpop-sec{display:flex;flex-direction:column;gap:2px;padding-top:var(--sp-2);margin-top:var(--sp-2);border-top:1px solid var(--line-soft)}
.padpop .btn{align-self:flex-start;margin-top:var(--sp-2)}
/* the tools row: sizes, Pause, Restart and Full screen with their words while there is room, then Play and Edit */
.tools .grow{flex:1 1 auto}
.tools .hint{color:var(--muted);font-size:var(--fs-small);white-space:nowrap}
.tools .tbtn .kbd{height:18px;min-width:18px;padding:0 4px}
.tools .tpause[aria-pressed="true"]{background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--edt-line);color:var(--edt)}
.tools .tpause[aria-pressed="true"] .kbd{border-color:var(--edt-line);background:transparent;color:inherit}
/* Mute pressed: the game is muted in this window (the top bar's Muted pill says so too) */
.tools .tmute[aria-pressed="true"],.fsbar .tbtn[aria-pressed="true"]{background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--edt-line);color:var(--edt)}
.tfocus{display:inline-flex;align-items:center;gap:6px;flex:none;height:26px;padding:0 11px;border-radius:var(--r-pill);background:var(--surface-1);box-shadow:inset 0 0 0 1px var(--line-strong);color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui);white-space:nowrap;transition:color var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.tfocus:hover{color:var(--text);box-shadow:inset 0 0 0 1px var(--line-field)}
.tfocus .ic{color:var(--edt)}
.tfocus[hidden]{display:none}
/* a note about an object: the object as a chip in the editor's head (it can be taken off), and on the note's card */
.shead .st-sub:has(.about){display:inline-flex;align-items:center;gap:var(--sp-2);min-width:0}
.shead .about{flex:none;gap:5px;max-width:240px;padding:0 3px 0 8px;border-color:var(--bar-line);background:var(--bar-fill);color:var(--bar-strong)}
.shead .about span{min-width:0;overflow:hidden;text-overflow:ellipsis}
.about-x{display:grid;place-items:center;flex:none;width:16px;height:16px;border-radius:50%;color:var(--bar-text)}
.about-x:hover{background:var(--hover);color:var(--bar-strong)}
/* the stage is night in both themes: a neutral ground around the game, the frame of a note and a file's picture */
.app.play .stage,.app.play .spic,.app.play .vstage{color-scheme:dark;${NIGHT}}
.stage{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;background:var(--stage)}
.app.play .spic{background:var(--stage)}
.gbox{position:absolute;background:#000;overflow:hidden;border-radius:var(--r-md);box-shadow:var(--shadow-md),0 0 0 1px var(--pane-line)}
.gbox.fit{inset:0;border-radius:0;box-shadow:none}
.gbox iframe{display:block;border:0;background:#000;transform-origin:0 0}
.gbox.fit iframe{width:100%;height:100%}
.size-tag{position:absolute;left:0;right:0;bottom:8px;z-index:3;display:flex;justify-content:center;pointer-events:none}
.app.fs .size-tag{display:none}
.stage-note{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:4;max-width:min(460px,calc(100% - 32px))}
/* toasts sit at the top of the stage, under both bars */
.app.play .toasts{top:12px}
.app.fs .toasts{top:68px}
/* a build that failed: a bar over the stage, in the stage's column: what happened, the compiler's line, Try again */
.app.play .errbar{align-items:flex-start;gap:10px;padding:10px 12px 10px 14px;font-weight:400}
.errbar>.ic{flex:none;margin-top:1px;color:var(--rej-edge)}
.errbar-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:3px}
.errbar-say{color:var(--text);font-weight:600}
.errbar-raw{color:var(--muted);font:var(--fs-small)/1.4 var(--font-code);overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.errbar .btn{flex:none}
.play-report{min-width:0;color:var(--text);font-size:var(--fs-small)}
.play-report summary{width:fit-content;color:var(--accent-text);cursor:pointer;padding:4px 0;font-weight:600}
.play-report pre{max-height:18vh;margin:4px 0 0;padding:8px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--surface-1);border:1px solid var(--line);border-radius:var(--r-md);font:var(--fs-small)/1.45 var(--font-code);user-select:text}
.blocked-file{margin:8px 14px}
.blocked-file p{margin:4px 0}
/* full screen: the stage alone, a floating bar that hides when the mouse rests */
.app.play.fs{height:100dvh;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);grid-template-areas:"stage"}
.app.play.fs .top,.app.play.fs .insp,.app.play.fs .stage-wrap>.tools,.app.play.fs .errbar,.app.play.fs .padpop{display:none}
.fsbar{position:absolute;top:12px;left:50%;transform:translateX(-50%);z-index:20;display:flex;align-items:center;gap:4px;padding:5px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--glass);box-shadow:var(--pop);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);transition:opacity var(--t-base) var(--ease),transform var(--t-base) var(--ease)}
.app:not(.fs) .fsbar{display:none}
.fsbar.idle{opacity:0;transform:translate(-50%,-10px);pointer-events:none}
.fsbar .tsep{height:22px}
/* the closing screen after the session ended, on the document frame: the receipt of the notes */
.ended-list{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface);overflow:hidden;font-size:var(--fs-ui)}
.ended-list li{margin:0;padding:var(--sp-3) var(--sp-4);border-top:1px solid var(--line-soft)}
.ended-list li:first-child{border-top:0}
.ended-row{display:flex;align-items:flex-start;gap:9px;min-width:0}
.ended-name{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:normal}
.ended-said{margin:6px 0 0 31px;color:var(--muted);font-size:var(--fs-ui);white-space:pre-wrap;word-break:break-word}
.ended-said b{color:var(--text);font-weight:600}
.ended-tip{margin:var(--sp-3) 0 0;color:var(--muted);font-size:var(--fs-ui)}
body.doc .closing-actions button{cursor:pointer}
/* a field's label, in the small capitals of every label of the family */
.app.play .field-label{font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}
.app.play .field-label .hint{font-size:var(--fs-small);letter-spacing:0;text-transform:none}
/* the side panel is the notes panel's (NOTES_PANEL_CSS): its tabs Notes, Tweaks (while the game shares something to
   tune) and Files, the panes and Note at its foot. Under Tweaks, its own tabs as a second row. */
.stabs{display:flex;align-items:stretch;gap:2px;height:34px;padding:0 8px;overflow:hidden}
.stabs[hidden]{display:none}
.stab{position:relative;display:inline-flex;align-items:center;gap:6px;flex:none;padding:0 9px;color:var(--muted);font-size:var(--fs-ui);font-weight:600;white-space:nowrap;border-bottom:2px solid transparent;transition:color var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease)}
.stab:hover{color:var(--text);border-bottom-color:var(--line-strong)}
.stab[aria-selected="true"]{color:var(--text);border-bottom-color:var(--accent-line)}
.stab[aria-selected="true"]>.ic{color:var(--accent-text)}
/* the sizes as icons (their tooltips name them) */
.tsizes .seg-btn{padding:0 8px}
.stage-wrap>.tools{gap:var(--sp-3)}
.tgroup{display:flex;align-items:center;min-width:0}
.tgroup-row{display:flex;align-items:center;gap:6px}
.tgroup:has(>.tgroup-row>.emodes[hidden]){display:none}
.tools.editing .tg-playback,.tools:not(.editing) .tg-edit{display:none}
/* less room: the tools lose their words and keys, then the row scrolls sideways rather than squeeze its groups */
@media (max-width:1180px){.tools .tl,.tools .tbtn .kbd{display:none}}
/* at any width, a row that still does not fit (a wide system font) folds as narrower windows do, measured (fitTools):
   the keys, then the words, then the focus pill's words */
.tools.ptools-compact .tbtn .kbd,.tools.ptools-compact2 .tl,.tools.ptools-compact3 .tfocus .lbl{display:none}
.tools.ptools-compact3 .tfocus{padding:0 8px}
@media (max-width:900px){.stage-wrap>.tools{gap:var(--sp-2);overflow-x:auto;scrollbar-width:none}.stage-wrap>.tools::-webkit-scrollbar{display:none}.stage-wrap>.tools .tgroup{flex:none}}
/* a phone: the tools row keeps the sizes, Pause, Restart, Play and Edit; the focus pill is its icon */
@media (max-width:560px){.tools .tfs,.tsizes+.tsep{display:none}.tsizes .seg-btn{padding:0 6px}.stage-wrap>.tools.editing{gap:6px;padding-left:6px;padding-right:6px}.tfocus{padding:0 8px}.tfocus .lbl{display:none}}
.empty{display:flex;flex-direction:column;align-items:center;gap:10px;padding:34px 22px;text-align:center;color:var(--muted)}
.empty .card-ico{width:44px;height:44px;border-radius:var(--r-lg)}
.empty b{color:var(--text);font-size:var(--fs-read)}
.fbar{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line-soft)}
.fbar .field-input{height:30px;font-size:var(--fs-ui)}
.ftop{display:flex;align-items:center;gap:8px}
.ftop .field-input{flex:1;min-width:0}
.fgroupby{flex:none;margin-left:auto}
.fgroupby .seg-btn{height:26px;font-size:var(--fs-small)}
.fbar .chips{flex-wrap:wrap;gap:4px}
.fbar .chip{flex:none;min-height:24px;padding:0 9px;font-size:var(--fs-small);font-weight:600}
.fbar .chip .n{font:600 var(--fs-micro)/1.2 var(--mono);opacity:.7;margin-left:2px}
.fnote{display:flex;align-items:center;gap:6px;color:var(--muted);font-size:var(--fs-small)}
.fgroup{display:flex;align-items:center;gap:8px;padding:12px 14px 4px}
.fgroup-btn{display:inline-flex;align-items:center;gap:6px;margin:-3px -6px;padding:3px 6px;border-radius:var(--r-sm);color:var(--muted);transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.fgroup-btn:hover{background:var(--hover);color:var(--text)}
.fgroup-btn:hover .eyebrow{color:var(--text)}
.fgroup-btn[aria-pressed="true"]{color:var(--accent-text)}
.fgroup-btn[aria-pressed="true"] .eyebrow{color:var(--accent-text)}
.flist{padding:0 6px 14px}
.frow{display:flex;align-items:center;gap:10px;width:100%;padding:6px 8px;border-radius:var(--r-md);text-align:left}
.frow:hover{background:var(--hover)}
.fthumb{width:38px;height:38px;border-radius:var(--r-md);flex:none;display:grid;place-items:center;overflow:hidden;color:var(--muted);background:var(--raised);box-shadow:inset 0 0 0 1px var(--pane-line)}
.fthumb.pic{${CHECKER(16)}}
.fthumb img{max-width:100%;max-height:100%;object-fit:contain;image-rendering:pixelated}
.ftext{flex:1;min-width:0;display:flex;flex-direction:column}
.fname{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fsub{color:var(--muted);font-size:var(--fs-small);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* search: the words found, the part of the prompt a file was found by, and the row shown from an object's asset */
.fwhy{color:var(--muted);font-size:var(--fs-small);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fwhy b{font-weight:600}
.frow mark{background:var(--accent-soft);color:var(--text);border-radius:var(--r-sm);box-shadow:0 0 0 1px var(--accent-soft)}
.frow.is-found{background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent-line)}
.fbar .chip .ldot{width:7px;height:7px}
/* a green dot: the game has loaded that file (the line over the list says so) */
.ldot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--acc)}
/* the file viewer */
.vstage{position:relative;height:min(48vh,480px);overflow:auto;border-radius:var(--r-md);${CHECKER(16)};display:flex;margin-top:12px}
.vstage img{display:block;flex:none;max-width:none;height:auto;margin:auto}
.vstage.pixel img{image-rendering:pixelated}
.sheet.sheet-3d{width:min(1080px,calc(100vw - 32px))}
.vstage.v3d{height:min(62vh,640px);background:var(--stage);display:block;overflow:hidden;position:relative}
.vstage.v3d .empty,.vstage.v3d .callout{position:absolute;inset:auto 24px;top:50%;transform:translateY(-50%)}
.v3d-canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab}
.v3d-canvas:active{cursor:grabbing}
.v3d-hint{position:absolute;left:12px;bottom:10px;padding:4px 9px;border-radius:var(--r-md);background:var(--tag);color:#fff;font-size:var(--fs-small);pointer-events:none}
.fthumb.model{background:var(--raised)}
.fthumb.model img{image-rendering:auto}
.vtools{display:flex;align-items:center;gap:8px;margin-top:12px;flex-wrap:wrap}
.vfacts{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin-top:14px;font-size:var(--fs-ui)}
.vfacts dt{color:var(--muted)}.vfacts dd{margin:0;min-width:0;word-break:break-word;white-space:pre-wrap}
.aplayer{display:flex;align-items:center;gap:12px;margin-top:12px}
.wave{flex:1;height:136px;border-radius:var(--r-md);background:var(--well);cursor:pointer;display:block;width:100%}
.atime{color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums;white-space:nowrap}
/* the checkpoint: your agent's question as a card at the top of the Notes tab; one line once it is answered and a
   newer build has loaded */
.vbox{margin:12px 12px 0;padding:12px;border-radius:var(--r-lg);background:linear-gradient(var(--tgt-soft),var(--tgt-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--tgt-line);display:flex;flex-direction:column;gap:10px}
.vbox .eyebrow{color:var(--tgt)}
.vbox[hidden]{display:none}
.vb-q{font:700 var(--fs-read)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
.vb-choices{display:flex;gap:6px}
.vb-choices .btn{flex:1 1 0;min-width:0;padding:0 8px}
.vb-words{min-height:60px;width:100%;resize:vertical}
.vb-foot{display:flex;align-items:center;gap:8px;min-height:20px}
.vb-foot .linkbtn{margin-right:-6px}
.vb-sent,.vb-reply{margin:0;color:var(--text);font-size:var(--fs-ui);white-space:pre-wrap;word-break:break-word}
.vb-sent b,.vb-reply b{font-weight:600}
.vb-reply{padding-top:9px;border-top:1px solid var(--tgt-line)}
.vbox.folded{padding:0}
.vb-fold{display:flex;align-items:center;gap:8px;width:100%;min-height:38px;padding:0 12px;border-radius:var(--r-lg);text-align:left}
.vb-fold:hover{background:var(--hover)}
.vb-fold .vb-short{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:var(--fs-small)}
.vb-fold .ic{flex:none;color:var(--muted)}
/* the controller popover's lines */
.padline{display:flex;align-items:center;gap:8px;min-height:30px;font-size:var(--fs-ui);min-width:0}
.padline>.ic{color:var(--muted)}
.padline>span:first-of-type{color:var(--muted);font-weight:600;flex:none}
.padline>b{flex:1 1 auto;min-width:0;text-align:right;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.padline>b.ok{color:var(--acc)}
.padline.say{align-items:flex-start;padding:6px 0}
.padline.say>.ic{margin-top:2px}
.padline.say>span:first-of-type{flex:1 1 auto;min-width:0;color:var(--text);font-weight:400}
.padline.say.ok>.ic{color:var(--acc)}
.padline.say.warn>.ic{color:var(--edt)}
.padout{margin:2px 0;font-size:var(--fs-ui);color:var(--text)}
.padout.faint{color:var(--muted)}
.steps{list-style:none;margin:0;padding:2px 0 4px;display:flex;flex-direction:column;gap:6px}
.steps li{display:flex;gap:8px;align-items:center;color:var(--muted)}
.steps li.ok{color:var(--acc)}
/* the key list: a heading over each group, the keys in one column across the groups; a phone drops the slashes
   between keys so five of them stay on one line */
.keys-head{margin:var(--sp-4) 0 0}
.keys-head:first-child{margin-top:var(--sp-3)}
.sheet .keys{grid-template-columns:168px minmax(0,1fr);padding:8px 0 2px}
.sheet .keys dd{color:var(--text)}
@media (max-width:520px){.sheet .keys{grid-template-columns:132px minmax(0,1fr);gap:9px 12px}.sheet .keys dt{flex-wrap:wrap;gap:3px}.sheet .keys .ksep{display:none}}
@media (max-width:900px){
/* one column: the tools, the stage, then the panel as a block that folds. The rules the layout needs are all here,
   so it holds at every width this block covers. */
.app.play{--tools-h:46px;grid-template-columns:minmax(0,1fr);grid-template-rows:auto var(--tools-h) auto minmax(0,1fr) auto auto auto;grid-template-areas:"top" "tools" "err" "stage" "strip" "act" "panel"}
.app.play .session-head{padding:0 8px 2px 12px}
.app.play .wide-only{display:none}
.app.play .insp{position:static;z-index:auto;height:45dvh;border-left:0;border-top:1px solid var(--line);box-shadow:none}
/* folded: its bar and Note stay */
.app.play .insp.min{height:auto;max-height:none}
.app.play .insp.min>:not(.insp-toggle):not(.insp-foot){display:none}
.app.play .insp.min>.insp-foot{border-top:0;padding-top:0}
.app.play .insp-toggle{position:static;display:flex;flex:none}
.insp-toggle .ic.chev{margin-left:auto;transition:transform var(--t-base) var(--ease)}
.insp.min .insp-toggle .ic.chev{transform:rotate(180deg)}
.tools .hint{display:none}
.padpop{left:8px;right:8px;width:auto}
/* a short question (delete, end, reload, the keys) stays a sheet of its own size: it does not fill the window */
.app.play .sheet-sm{width:min(520px,calc(100vw - 24px));height:fit-content;max-height:calc(100dvh - 24px);margin:auto;border:1px solid var(--line-strong);border-radius:var(--r-lg)}
}
.app.play .end-options{flex-wrap:wrap}
@media(max-width:410px){.app.play .end-options{display:grid;grid-template-columns:1fr 1fr}.app.play .end-options .grow{display:none}.app.play .end-options .btn-ghost{grid-column:1/-1;justify-self:start}}
@media (max-width:680px){.top .lbl-wide{display:none}.top .lbl-narrow{display:inline}.top .btn-ghost{padding:0 8px}.top .reload{padding:0 10px}.app.play .top-actions{gap:2px}.app.play .insp{height:min(42dvh,calc(100dvh - var(--top-h) - var(--pr-bottom,0px) - var(--tools-h) - 124px))}.app.play .top-mid{gap:4px}.app.play .top .pill{padding:0 7px}}
@media(max-width:680px){.session-trail{max-width:none}.top-mid:has(+ .session-trail:not([hidden])):not(:has([data-building])),.top-mid:has([data-building])+.session-trail{display:none}}
/* A short landscape viewport has room for an inspector beside the scene. Folding brings the full width back. */
@media (min-width:760px) and (max-width:900px) and (max-height:520px){
 .app.play:not(.fs):has(.insp:not(.min)){grid-template-columns:minmax(0,1fr) 296px;grid-template-rows:var(--top-h) var(--tools-h) auto minmax(0,1fr);grid-template-areas:"top top" "tools panel" "err panel" "stage panel"}
 .app.play .insp:not(.min){height:auto;border-top:0;border-left:1px solid var(--line)}
}
/* Keep both Play and Edit reachable beside the tools, even at 320 px. */
@media (max-width:440px){
 .app.play .stage-wrap>.tools{gap:3px;padding:0 4px}
 .app.play .tgroup-row,.app.play .egbar{gap:2px}
 .app.play .egsep,.app.play .om-placebtn .chev,.app.play .emodes .seg-btn>.ic,.app.play .emode-dot{display:none}
 .app.play .egseg{gap:0}
 .app.play .egbtn,.app.play .emodes .seg-btn{padding:0 5px}
 .app.play .tsizes .seg-btn{padding:0 4px}
 .app.play .tools .tfocus{padding:0 5px}
}
/* a phone: the error bar is two rows, what happened with Try again, then the compiler's line */
@media (max-width:560px){.app.play .errbar{flex-wrap:wrap}.app.play .errbar-text{flex-basis:calc(100% - 140px)}}
</style>`;

/** The window. Each note is a send of the hidden form's token with the note's fields, answered with JSON. */
export function renderPlayPage({ view, token, nonce, ctx = null }: { view: PlayView; token: string; nonce?: string; ctx?: PageKindCtx<PlayState> | null }) {
  const data = pageData(view, ctx);
  const body = [
    KIT_CSS,
    `<style>${MODE_BAR_CSS}</style>`,
    PAGE_CSS,
    EDITOR_CSS,
    CAMERA_CSS,
    NOTE_CSS,
    NOTES_PANEL_CSS,
    '<div id="app" class="app play shell"></div>',
    // the mark of the top bar: the app copies it in (it builds its DOM from text, never from markup)
    `<template id="pr-mark">${MARK_SVG(28)}</template>`,
    // the closing screen is a document page: its top bar and footer, copied in when the window ends
    `<template id="pr-doc-head">${brandHeader('<span>Play</span>')}</template>`,
    `<template id="pr-doc-foot">${brandFooter()}</template>`,
    `<form method="post" id="send" hidden><input type="hidden" name="token" value="${escapeHtml(token)}"></form>`,
    '<noscript><p>The playtest window needs JavaScript: the game runs in it.</p></noscript>',
    // shown when the app cannot start (K.mount, or the guard around the app below): never a blank tab
    '<div id="plain" class="plain"><p>The playtest window could not start: reload the page, or tell your agent (the browser console says why).</p></div>',
    `<script type="application/json" id="pixelriver-data">${jsonForScript(data)}</script>`,
    // the app gets the review kit, the page snapshot (./play-capture.mts), the live editor (./play-editor.mts), the namer
    // of unnamed notes (./play.mts), the note kit, the notes panel, the 3D viewer's parts and the object menu's geometry, all as source
    // text, under the nonce
    nonce ? `<script nonce="${escapeHtml(nonce)}">try { (${playApp.toString()})(${KIT_SCRIPT}, ${captureGamePage.toString()}, ${editorApp.toString()}, ${GIZMO_SCRIPT}, ${autoNameText.toString()}, ${noteKit.toString()}, ${notesPanel.toString()}, ${modelKit.toString()}, ${MENU_GEO_SCRIPT}, ${modeBar.toString()}, ${cameraTools.toString()}); } catch (err) { document.getElementById('plain').classList.add('show'); console.error('The playtest window could not start.', err); }</script>` : '',
  ];
  return htmlPage({ title: `PixelRiver: playtest${view.session.title ? ` · ${view.session.title}` : ''} · Editor`, layout: 'app', body: body.filter(Boolean).join('\n') });
}

const closedPage = () => renderMessagePage({ title: 'This playtest window is closed', message: 'This playtest session ended, or a newer window replaced it. Request another playtest in Agent Chat.' });

/** The `play` page kind. */
export const playPageKind = Object.freeze({
  scripts: true,
  reopenable: true,
  // a new server for the same session (a second `pixelriver play`, a server that was killed) goes on with the open tabs
  resumes: true,
  // a port of its own, so the same origin window after window: the side panel's layout, size and tools live in browser
  // storage, which is per origin
  stablePort: true,
  // the notes' frames never change once sent
  cacheFiles: true,
  reopenedMessage: () => 'This playtest window lost its session in this browser. Open the link your agent gave you again.',
  doneMessage: () => ({ title: 'Session ended', text: 'This playtest session has ended: your agent has your notes. Ask it to open the window again to keep playing.' }),
  maxBodyBytes: MAX_FORM_BYTES,
  prepare(ctx: PagePrepareCtx<PlayState>) {
    const v = pageView(ctx);
    if (!v) throw Object.assign(new Error('this playtest session no longer exists'), { code: 'play-session-missing' });
    if (!currentBuildDir(v.root, v.session)) throw Object.assign(new Error('this playtest session has no build to serve'), { code: 'play-build-missing' });
    const ms = ctx.deps?.beatMs;
    const selected = ctx.env?.PIXELRIVER_PLAY_SNAPSHOT;
    const previous = selected && playableBuilds(v.root, v.session).find((b) => selected === v.session.id + '/' + b.n);
    if (previous && previous.n !== v.session.build?.n) ctx.state.preview = previous.n;
    ctx.state.stopBeat = startBeat({ home: ctx.home, name: ctx.name, root: v.root, id: v.session.id, ms: typeof ms === 'number' ? ms : undefined });
    // asked now, so the first page already knows whether Home runs
    homeAddress(ctx, v.root);
  },
  // the 3D viewer (three.js, vendored and bundled): loaded by the window when the player opens a model
  modules: () => ({ 'three-viewer.mjs': THREE_VIEWER }),
  game(ctx: PageKindCtx<PlayState>) {
    const v = pageView(ctx);
    if (!v) return null;
    if (ctx.state.preview && !playableBuilds(v.root, v.session).some((b) => b.n === ctx.state.preview)) return null;
    return servedBuildDirs(v.root, v.session, ctx.state.preview);
  },
  files(ctx: PageKindCtx<PlayState>) {
    const v = pageView(ctx);
    if (!v) return [];
    const key = pageFilesKey(v);
    const hit = pageFilesCache.get(v.session.id);
    if (hit && hit.key === key) return hit.list;
    const notes = listNotes(v.root, v.session.id);
    const last = notes.at(-1)?.n ?? 0;
    const byN = new Map(notes.map((n) => [n.n, n]));
    // note n: file 2n-2 is the frame with its marks drawn on (or the frame), 2n-1 the clean frame (to edit the marks)
    const list = Array.from({ length: last * 2 }, (_, i) => {
      const note = byN.get(Math.floor(i / 2) + 1);
      const rel = i % 2 === 0 ? note?.marked || note?.frame : note?.frame;
      return rel ? path.resolve(v.root, rel) : null;
    });
    pageFilesCache.set(v.session.id, { key, list });
    return list;
  },
  async api(name: string, _query: URLSearchParams, ctx: PageKindCtx<PlayState>) {
    const v = pageView(ctx);
    if (!v) return undefined;
    if (name === 'live') return live(v, ctx);
    if (name === 'panels') return { panels: readPanelFiles(v.root) };
    if (name === 'files') {
      const dir = currentBuildDir(v.root, v.session);
      const n = field(v.session.build, 'n') ?? 0;
      const key = `${v.session.id}:${n}`;
      if (!filesCache.has(key)) {
        // what each file is in the game (its wiki family and role): loaded with the first list, never for `pixelriver play`
        const { filesWithRoles } = await import('./file-roles.mts');
        const listed = dir ? buildFiles(v.root, dir) : { files: [], truncated: false };
        filesCache.set(key, { files: filesWithRoles(v.root, listed.files), truncated: listed.truncated });
      }
      // set just above when it was missing
      const { files, truncated } = filesCache.get(key)!;
      return { build: n, files, truncated };
    }
    return undefined;
  },
  render(ctx: PageKindCtx<PlayState>) {
    const v = pageView(ctx);
    return v && !v.session.ended ? renderPlayPage({ view: v, token: ctx.token, nonce: ctx.nonce, ctx }) : closedPage();
  },
  onSubmit(form: FormData | URLSearchParams, ctx: PageKindCtx<PlayState>) {
    const v = pageView(ctx);
    // whatever this send writes (a note, an edit, a deletion) shows in the files list at once
    if (v) pageFilesCache.delete(v.session.id);
    if (!v || v.session.ended) return { json: { ok: false, error: 'This playtest session has ended.' } };
    const action = form.get('action');
    if (action === 'build-frame') return { json: { ok: rememberBuildFrame(v.root, v.session, Number(form.get('build')), form.get('frame'), form.get('moment') === 'play') } };
    if (action === 'preview' || action === 'restore') {
      const n = Number(form.get('build'));
      const version = playableBuilds(v.root, v.session).find((b) => b.n === n);
      if (!version || v.session.building || (action === 'restore' && version.n === v.session.build?.n)) {
        return { json: { ok: false, error: 'Build history changed. Reopen it and choose a playable version.' } };
      }
      ctx.state.preview = action === 'preview' && n !== v.session.build?.n ? n : undefined;
      if (action === 'preview') return { json: { ok: true, preview: ctx.state.preview ?? null } };
      const r = startRebuild(v.root, v.session.id, { restore: n });
      return { json: r.ok ? { ok: true, since: r.since } : r };
    }
    if (ctx.state.preview && (action === 'editor' || action === 'rebuild')) return { json: { ok: false, error: 'Return to the latest build before making changes.' } };
    if (action === 'note') {
      const parsed = parseNoteForm(form);
      if (parsed.error) return { json: { ok: false, error: parsed.error } };
      // the input recording the window froze with the note's moment (play-recording.mts), checked on its own: its size
      // limit is its own, apart from the context's and the form's
      const build = field(parsed.input.context, 'build');
      const recording = { field: parseRecordingField(form.get('recording')), build: typeof build === 'number' && Number.isSafeInteger(build) ? build : null };
      // a note sent while playing a kept version (Play latest) says which: the agent reproduces it there if its code moved on
      const kept = v.session.latest === true ? field(v.session.build, 'version') : null;
      const context = isRecord(kept) ? { ...parsed.input.context, version: { id: kept.id, label: kept.label, commit: kept.commit ?? null } } : parsed.input.context;
      // the window sends a note again when its answer was lost (the server started again in between): it is saved once
      const asked = form.get('noteRequest');
      const request = typeof asked === 'string' && /^[a-f0-9-]{36}$/.test(asked) ? asked : null;
      const saved = request ? listNotes(v.root, v.session.id, { deleted: true }).find((n) => n.request === request) : null;
      const note = saved ?? writeNote(v.root, v.session.id, { ...parsed.input, context, recording, request });
      return { json: { ok: true, note: windowNote(note) } };
    }
    if (action === 'answer') {
      const n = Number(form.get('n'));
      const note = Number.isSafeInteger(n) && n > 0 ? readNote(v.root, v.session.id, n) : null;
      if (!note || note.deleted) return { json: { ok: false, error: 'That note is gone.' } };
      if (note.status !== 'question') return { json: { ok: false, error: 'Your agent has not asked anything on this note.' } };
      const text = String(form.get('text') ?? '').trim();
      if (!text) return { json: { ok: false, error: 'Write your answer first.' } };
      if (note.items.length >= MAX_NOTE_ITEMS) return { json: { ok: false, error: 'This note is full. Send a new note with your answer.' } };
      return { json: { ok: true, note: windowNote(writeAnswer(v.root, v.session.id, n, { text })) } };
    }
    if (action === 'update' || action === 'delete') {
      const n = Number(form.get('n'));
      const note = Number.isSafeInteger(n) && n > 0 ? readNote(v.root, v.session.id, n) : null;
      // a deletion sent again (its answer was lost) finds it done
      if (note?.deleted && action === 'delete') return { json: { ok: true, deleted: n } };
      if (!note || note.deleted) return { json: { ok: false, error: 'That note is gone.' } };
      if (action === 'delete') return { json: { ok: true, deleted: deleteNote(v.root, v.session.id, n).n } };
      const parsed = parseEditForm(form);
      if (parsed.error) return { json: { ok: false, error: parsed.error } };
      // the same edit again (its answer was lost) makes no second version
      if (sameEdit(note, parsed.input)) return { json: { ok: true, note: windowNote(note) } };
      if (!parsed.input.items.some((it) => it.text || it.mark) && !note.subject) return { json: { ok: false, error: 'Write what you noticed (or mark the snapshot) first.' } };
      return { json: { ok: true, note: windowNote(updateNote(v.root, v.session.id, n, parsed.input)) } };
    }
    if (action === 'verdict') {
      if (!v.session.checkpoint) return { json: { ok: false, error: 'This window has no question to answer.' } };
      const parsed = parseVerdictForm(form);
      if (parsed.error) return { json: { ok: false, error: parsed.error } };
      const rec = writeWindowVerdict(v.root, v.session.id, parsed.input);
      return { json: { ok: true, verdict: windowVerdict(rec) } };
    }
    if (action === 'device') {
      const parsed = parseDeviceForm(form);
      if (parsed.error) return { json: { ok: false, error: parsed.error } };
      const ptr = writeDeviceCheck(v.root, v.session.id, parsed.input);
      return { json: { ok: true, device: { pass: ptr.pass, what: ptr.what } } };
    }
    if (action === 'editor') {
      const payload = form.get('payload');
      const parsed = parseEditorPayload(payload);
      if (parsed.error) return { json: { ok: false, error: parsed.error } };
      // A reply can disappear after the file and note landed. Only the same tab's exact retry gets the receipt.
      const request = form.get('request');
      const key = typeof request === 'string' && /^[a-f0-9-]{36}$/.test(request)
        ? request + createHash('sha256').update(String(payload)).digest('hex') : null;
      const prior = key && ctx.state.edits?.get(key);
      if (prior) return { json: prior };
      // Play latest plays an older version than the agent's code: Keep writes nothing and tells the agent the values
      const latest = v.session.latest === true;
      const written = latest ? [] : writeEditorFiles(v.root, parsed.input.files);
      const kept = field(v.session.build, 'version');
      const report = latest ? keptInVersionNote(parsed.input, isRecord(kept) && typeof kept.label === 'string' ? { id: String(kept.id), label: kept.label, commit: typeof kept.commit === 'string' ? kept.commit : null, at: String(kept.at ?? '') } : null) : editorNoteInput(parsed.input, written);
      const tell = report.files.length || report.changes.length || (parsed.input.agent && !written.length && !parsed.input.changes.length);
      const note = tell ? writeNote(v.root, v.session.id, report) : null;
      const json: EditReceipt = { ok: true, files: written, note: note ? windowNote(note) : null };
      if (key) {
        const recent = ctx.state.edits ??= new Map<string, EditReceipt>();
        recent.set(key, json);
        for (const first of recent.keys()) {
          if (recent.size <= 8) break;
          recent.delete(first);
        }
      }
      return { json };
    }
    // where an object's menu shows: the owner's choice for this project on this computer (an empty value clears it)
    if (action === 'pref') {
      const r = writePlayPref(v.root, String(form.get('key') ?? ''), String(form.get('value') ?? ''));
      return { json: r.ok ? { ok: true, prefs: windowPrefs(v.root) } : { ok: false, error: r.error } };
    }
    if (action === 'rebuild') {
      // deps.build is the tests' seam (a build that needs no Vite): the page server's runPage call passes none
      // (commands/page-server.mts), a test a stand-in for buildForPlay; nothing checks it
      const build = ctx.deps?.build as typeof buildForPlay | undefined;
      // a Play latest session reloads onto the newest playable version, never the working tree
      const r = startRebuild(v.root, v.session.id, { env: ctx.env, ...(typeof build === 'function' ? { build } : v.session.latest === true ? { build: latestBuild } : {}) });
      return { json: r.ok ? { ok: true, already: Boolean(r.already), since: r.since } : { ok: false, error: r.error } };
    }
    if (action === 'end') {
      updateSession(v.root, v.session.id, { ended: { at: isoDateTime(), by: 'player' } });
      return { json: { ok: true, ended: true }, done: true, result: { session: v.session.id, ended: 'player' } };
    }
    return { json: { ok: false, error: 'Unknown action.' } };
  },
});

registerPageKind(PAGE_KIND, playPageKind);
