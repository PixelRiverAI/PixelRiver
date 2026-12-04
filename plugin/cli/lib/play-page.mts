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
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  autoNameText, buildFiles, currentBuildDir, deleteNote, editorNoteInput, parseEditorPayload, readPanelFiles, servedBuildDirs, listNotes, MAX_NOTE_ITEMS, MAX_NOTE_NAME, MAX_NOTE_TEXT, NOTE_TAGS, noteAnswers, notePoints, parseDeviceForm, parseEditForm, parseNoteForm, parseVerdictForm,
  projectObjectMenu, readNote, readPlayPrefs, readSession, SESSION_ID_RE, sessionDir, startRebuild, updateNote, updateSession, windowVerdicts, writeAnswer, writeDeviceCheck, writeEditorFiles, writeJsonAtomic, writeNote, writePlayPref, writeWindowVerdict,
} from './play.mts';
import { homeAlive } from './home-link.mts';
import { parseRecordingField } from './play-recording.mts';
import { listensFor } from './listening.mts';
import { NIGHT, NOTE_CSS, noteKit, noteSummary } from './note-kit.mts';
import { isReviewSession, MARK_INK } from './play-review.mts';
import { modelKit } from './review-media.mts';
import { EDITOR_CSS, GIZMO_SCRIPT, MENU_GEO_SCRIPT, editorApp } from './play-editor.mts';
import { isoDateTime } from './dates.mts';
import { SOUND_KEY } from './game-sound.mts';
import { field } from './guards.mts';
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
type PlayState = { stopBeat?: () => void };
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

/** What the window shows of the session: its build, a rebuild in progress or its error, and whether it ended. */
function sessionSummary(session: PlaySession) {
  return {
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
  return {
    ...noteSummary({ ...note, items: notePoints(note) }),
    status: note.status,
    answers: noteAnswers(note).map((a) => ({ text: a.text ?? '', at: a.at ?? null })),
    build: Number.isSafeInteger(build) ? build : null,
  };
}

/** How long an answer about the game's Home page is used before it is asked again. */
const HOME_CHECK_MS = 10_000;
/** Per game folder: `{ at, port, asking }`, what the last ask of `homeAlive` said. */
const homeSeen = new Map();
/**
 * The plain address of the game's Home page while its server runs, else null: what the window's Home link opens. It
 * holds no token (the page opens only in a browser that already has Home's session). The answer is the last ask's;
 * a new one is made in the background at most every HOME_CHECK_MS, so a poll never waits on it.
 */
function homeAddress(ctx: PlayCtx, root: string) {
  const hit = homeSeen.get(root) ?? { at: 0, port: null, asking: false };
  homeSeen.set(root, hit);
  if (!hit.asking && Date.now() - hit.at >= HOME_CHECK_MS) {
    hit.asking = true;
    const ask = ctx.deps?.homeAlive ?? homeAlive;
    Promise.resolve()
      .then(() => ask(ctx.home, root))
      .then((a) => { hit.port = a && a.running ? a.port : null; }, () => { hit.port = null; })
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

const live = (view: PlayView, ctx: PageKindCtx<PlayState> | null) => ({
  session: sessionSummary(view.session),
  prefs: windowPrefs(view.root),
  notes: listNotes(view.root, view.session.id).map(windowNote),
  verdicts: view.session.checkpoint ? windowVerdicts(view.root, view.session.id).map(windowVerdict) : [],
  home: ctx?.home ? homeAddress(ctx, view.root) : null,
  // a pixelriver play wait or turn wait runs (listening.mts): a note reaches the agent as it is sent
  listening: listensFor(view.root, 'play'),
});

/** The owner's answer to the checkpoint as the window shows it, with the agent's words on it. */
const windowVerdict = (x: Record<string, unknown>) => ({ n: x.n, verdict: x.verdict, words: x.words, at: x.at, area: x.area, build: x.build ?? null, reply: typeof field(x.reply, 'say') === 'string' ? field(x.reply, 'say') : null });

function pageData(view: PlayView, ctx: PageKindCtx<PlayState> | null) {
  return {
    ...live(view, ctx),
    game: view.session.title ?? null,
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
.app.play{position:relative;--strip-w:0px;grid-template-rows:var(--top-h) var(--tools-h) auto minmax(0,1fr) auto;grid-template-areas:"top top top" "strip tools panel" "strip err panel" "strip stage panel" "strip act panel";background:var(--chrome);color:var(--text);font-size:var(--fs-ui);line-height:1.45}
.stage-wrap{display:contents}
.app.play .insp{grid-area:panel}
.top{color-scheme:dark;${NIGHT}}
.brand h1{margin:0}
.pr-bar .pr-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* the title face is set a little tighter, as the kit sets its own headings */
.app.play .shead h2{letter-spacing:-.01em;word-spacing:-.2em}
.top .stamp{flex:none}
.top-mid{display:flex;align-items:center;justify-content:center;gap:var(--sp-2);min-width:0}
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
/* the top bar's links and chips: Home (while its page runs) and Controller (while one is connected) */
.top .home-link{gap:6px}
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
/* full screen: the stage alone, a floating bar that hides when the mouse rests */
.app.play.fs{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr);grid-template-areas:"stage"}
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
/* the side panel: its tabs, the open tab's pane (the one part that scrolls), and Note at its foot */
.app.play .insp{display:flex;flex-direction:column;overflow:hidden}
.insp>.itabs,.insp>.insp-foot{flex:none}
.ipane{flex:1 1 auto;min-height:0;overflow:auto}
.insp-foot{display:flex;align-items:center;gap:var(--sp-2);padding:var(--sp-3);border-top:1px solid var(--line);background:var(--chrome)}
.insp-foot[hidden]{display:none}
.insp-foot .btn{flex:1 1 auto}
/* a field's label, in the small capitals of every label of the family */
.app.play .field-label{font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}
.app.play .field-label .hint{font-size:var(--fs-small);letter-spacing:0;text-transform:none}
/* the panel's tabs: Notes, Tweaks (while the game shares something to tune) and Files as one segmented row; under
   Tweaks, its own tabs. Badges: accent = replies not read yet, amber = changes not kept, red = problems. */
.itabs{display:flex;flex-direction:column;background:var(--chrome);border-bottom:1px solid var(--line)}
.ptabs{display:flex;gap:2px;margin:calc((var(--tools-h) - 33px) / 2) var(--sp-3);padding:2px;border-radius:var(--r-md);background:var(--well);box-shadow:inset 0 0 0 1px var(--line)}
.ptab{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex:1 1 0;min-width:0;height:28px;padding:0 8px;border-radius:var(--r-sm);color:var(--muted);font-size:var(--fs-ui);font-weight:600;white-space:nowrap;transition:background var(--t-fast) var(--ease),color var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease)}
.ptab:hover{color:var(--text)}
.ptab[aria-selected="true"]{background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);color:var(--text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.ptab-n{color:var(--muted);font-weight:400;font-variant-numeric:tabular-nums}
.stabs{display:flex;align-items:stretch;gap:2px;height:34px;padding:0 8px;overflow:hidden}
.stabs[hidden]{display:none}
.stab{position:relative;display:inline-flex;align-items:center;gap:6px;flex:none;padding:0 9px;color:var(--muted);font-size:var(--fs-ui);font-weight:600;white-space:nowrap;border-bottom:2px solid transparent;transition:color var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease)}
.stab:hover{color:var(--text);border-bottom-color:var(--line-strong)}
.stab[aria-selected="true"]{color:var(--text);border-bottom-color:var(--accent-line)}
.stab[aria-selected="true"]>.ic{color:var(--accent-text)}
.sbadge{display:inline-block;min-width:15px;height:15px;padding:0 4px;border-radius:var(--r-pill);background:var(--accent);color:var(--accent-ink);font:600 var(--fs-micro)/15px var(--font);font-variant-numeric:tabular-nums;text-align:center;pointer-events:none}
.sbadge.edt{background:var(--edt);color:var(--edt-ink)}
.sbadge.rej{background:var(--rej-fill);color:var(--rej-ink)}
.sbadge.dot{min-width:0;width:7px;height:7px;padding:0;background:var(--accent-text)}
.ptab .sbadge+.sbadge{margin-left:-3px}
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
/* the Notes tab: the checkpoint's question first, then the notes, newest first; before the first note, what F2 does */
.nfirst{display:flex;flex-direction:column;gap:var(--sp-3);padding:var(--sp-4)}
.nunheard{margin:12px 12px 0}
.nunheard b{display:block;color:var(--text)}
.nunheard p{margin:2px 0 0;text-wrap:pretty}
.nfirst-say{color:var(--text);font-size:var(--fs-read);line-height:1.5;text-wrap:pretty}
.nfirst-keys{display:flex;flex-wrap:wrap;align-items:center;gap:6px var(--sp-3);color:var(--muted);font-size:var(--fs-small)}
.nfirst-keys span{display:inline-flex;align-items:center;gap:6px}
/* a note's own additions: the player's answers in its thread, and the field to answer the agent in */
.reply.mine{background:var(--surface-2);box-shadow:inset 0 0 0 1px var(--line)}
.reply.mine .ic{color:var(--muted)}
.nanswer{display:flex;align-items:flex-end;gap:6px}
.nanswer .ta{min-height:var(--h-md);max-height:140px;padding:6px 10px}
.nanswer .btn{flex:none}
/* a narrow window shows the notes side by side instead of one very wide picture each */
@media (max-width:900px){.app.play .nlist{display:grid;grid-template-columns:repeat(auto-fill,minmax(264px,1fr));align-items:start}}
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
.vbox{margin:12px 12px 0;padding:13px;border-radius:var(--r-md);background:linear-gradient(var(--tgt-soft),var(--tgt-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--tgt-line);display:flex;flex-direction:column;gap:9px}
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
.vb-fold{display:flex;align-items:center;gap:8px;width:100%;min-height:38px;padding:0 13px;border-radius:var(--r-md);text-align:left}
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
/* the top bar is two rows: the name and the buttons, and the pills under the name */
.app.play .top{grid-template-columns:minmax(0,1fr) auto;grid-template-rows:var(--top-h) auto;gap:0 var(--sp-2);padding:0 var(--sp-3)}
.app.play .top .brand{grid-column:1;grid-row:1}
.app.play .top .top-actions{grid-column:2;grid-row:1}
.app.play .top-mid{grid-column:1/-1;grid-row:2;justify-content:flex-start;align-items:flex-start;height:32px;margin-top:-4px;overflow:hidden}
.app.play .top-mid:empty{display:none}
.app.play .top-mid .pill{flex:none}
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
/* under both rows of the top bar while the pills' row shows */
.app.play:has(.top-mid:not(:empty)) .padpop{top:calc(var(--top-h) + 28px + 6px);max-height:calc(100% - var(--top-h) - 28px - 16px)}
/* a short question (delete, end, reload, the keys) stays a sheet of its own size: it does not fill the window */
.app.play .sheet-sm{width:min(520px,calc(100vw - 24px));height:fit-content;max-height:calc(100dvh - 24px);margin:auto;border:1px solid var(--line-strong);border-radius:var(--r-lg)}
}
/* a phone: the top bar keeps the mark, the name and its buttons, each as an icon or a short word */
@media (max-width:520px){.top .lbl-wide,.top .stamp{display:none}.top .lbl-narrow{display:inline}.top .btn-ghost{padding:0 8px}.top .reload{padding:0 10px}.app.play .top-actions{gap:2px}.top-actions:has(.pad-chip:not([hidden])) [data-fk="help"]{display:none}}
/* a phone: the error bar is two rows, what happened with Try again, then the compiler's line */
@media (max-width:560px){.app.play .errbar{flex-wrap:wrap}.app.play .errbar-text{flex-basis:calc(100% - 140px)}}
</style>`;

/** The window. Each note is a send of the hidden form's token with the note's fields, answered with JSON. */
export function renderPlayPage({ view, token, nonce, ctx = null }: { view: PlayView; token: string; nonce?: string; ctx?: PageKindCtx<PlayState> | null }) {
  const data = pageData(view, ctx);
  const body = [
    KIT_CSS,
    PAGE_CSS,
    EDITOR_CSS,
    NOTE_CSS,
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
    // of unnamed notes (./play.mts), the note kit, the 3D viewer's parts and the object menu's geometry, all as source
    // text, under the nonce
    nonce ? `<script nonce="${escapeHtml(nonce)}">try { (${playApp.toString()})(${KIT_SCRIPT}, ${captureGamePage.toString()}, ${editorApp.toString()}, ${GIZMO_SCRIPT}, ${autoNameText.toString()}, ${noteKit.toString()}, ${modelKit.toString()}, ${MENU_GEO_SCRIPT}); } catch (err) { document.getElementById('plain').classList.add('show'); console.error('The playtest window could not start.', err); }</script>` : '',
  ];
  return htmlPage({ title: `PixelRiver: playtest${view.session.title ? ` · ${view.session.title}` : ''}`, layout: 'app', body: body.filter(Boolean).join('\n') });
}

const closedPage = () => renderMessagePage({ title: 'This playtest window is closed', message: 'This playtest session ended, or a newer window replaced it. Ask your agent to open the playtest window again.' });

/** The `play` page kind. */
export const playPageKind = Object.freeze({
  scripts: true,
  reopenable: true,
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
    ctx.state.stopBeat = startBeat({ home: ctx.home, name: ctx.name, root: v.root, id: v.session.id, ms: ctx.deps?.beatMs });
    // asked now, so the first page already knows whether Home runs
    homeAddress(ctx, v.root);
  },
  // the 3D viewer (three.js, vendored and bundled): loaded by the window when the player opens a model
  modules: () => ({ 'three-viewer.mjs': THREE_VIEWER }),
  game(ctx: PageKindCtx<PlayState>) {
    const v = pageView(ctx);
    if (!v) return null;
    return servedBuildDirs(v.root, v.session);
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
    if (action === 'note') {
      const parsed = parseNoteForm(form);
      if (parsed.error) return { json: { ok: false, error: parsed.error } };
      // the input recording the window froze with the note's moment (play-recording.mts), checked on its own: its size
      // limit is its own, apart from the context's and the form's
      const build = field(parsed.input.context, 'build');
      const recording = { field: parseRecordingField(form.get('recording')), build: typeof build === 'number' && Number.isSafeInteger(build) ? build : null };
      const note = writeNote(v.root, v.session.id, { ...parsed.input, recording });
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
      if (!note || note.deleted) return { json: { ok: false, error: 'That note is gone.' } };
      if (action === 'delete') return { json: { ok: true, deleted: deleteNote(v.root, v.session.id, n).n } };
      const parsed = parseEditForm(form);
      if (parsed.error) return { json: { ok: false, error: parsed.error } };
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
      const parsed = parseEditorPayload(form.get('payload'));
      if (parsed.error) return { json: { ok: false, error: parsed.error } };
      const written = writeEditorFiles(v.root, parsed.input.files);
      const tell = parsed.input.agent || written.some((f) => f.ok);
      const note = tell ? writeNote(v.root, v.session.id, editorNoteInput(parsed.input, written)) : null;
      return { json: { ok: true, files: written, note: note ? windowNote(note) : null } };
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
      const r = startRebuild(v.root, v.session.id, { env: ctx.env, ...(typeof build === 'function' ? { build } : {}) });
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
