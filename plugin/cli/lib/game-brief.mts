// A plan is interview input. Saving one never changes project.json, starts work or authorizes paid generation.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gameBriefKit } from './game-brief.page.mjs';
import type { BriefState, GameFields } from './game-brief.page.mjs';
import { GAME_BRIEF_FILE as FILE, beforeBuild } from './game-start.mts';
import { isRecord } from './guards.mts';
import { interviewImage, interviewImageKinds, interviewLabel, interviewPoints } from './interview-art.mts';
import type { InterviewPoint } from './interview-art.mts';
import { findKeyShapes } from './key-shapes.mts';
import { linkOnTheWay } from './paths.mts';
import { pictureInfo } from './picture-info.mts';
import { decodePng } from './png.mts';
import { readProject } from './project-root.mts';
import { INTERVIEW_PICTURE } from './recipe-home.mts';
import { withFileLock, writeJsonAtomic } from './services/fsutil.mts';
import { ensureScratch } from './services/ledger.mts';
import { loadAtlas, styleById } from './styles.mts';
export { gameBriefKit, newGame, styleUiButton } from './game-brief.page.mjs';

const { options, uiModes, limits, maxQuestions, maxTargets, deferred, text, visualText, portable, portableLimit, targetColors } = gameBriefKit();
// Allow for escaped JSON inside the string fields, including multi-byte prompts and answers.
export const MAX_BRIEF_BYTES = 384 * 1024;
// Legacy reviews depend on the original digest, including each retired field's position.
export const legacyScopes = ['Exploration', 'Demo', 'Vertical slice', 'Full game', 'Staged project'];
export const legacyControls = ['All equally', 'Keyboard and mouse', 'Controller', 'Touch'];
const { finish, length, world, camera, target, ...remaining } = options;
const storedOptions = { finish, length, scope: legacyScopes, world, camera, target, controls: legacyControls, ...remaining };
const invalid = 'The saved brief needs repair. Copy your plan before refreshing.';
const digestOf = (fields: GameFields) => createHash('sha256').update(JSON.stringify(fields)).digest('hex');
export type BriefQuestion = { prompt: string; choices: string[]; recommended?: string };
type Original = { questions?: BriefQuestion[]; answers: string[] };
type Clarification = BriefQuestion & { answer: string; deferred?: true };
type Target = { kind: string; file: string; hash: string; label?: string; points?: InterviewPoint[]; colors?: string[] };
export const briefTextSafe = (s: unknown, n: number): s is string => typeof s === 'string' && s.length <= n
  && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s.replace(/[\n\t]/g, '')) && !findKeyShapes(s).length;
export const briefWords = (s: unknown, n: number): s is string => briefTextSafe(s, n) && !!s.trim();

export function validQuestion(q: unknown): q is BriefQuestion {
  return isRecord(q) && Object.keys(q).every((k) => ['prompt', 'choices', 'recommended'].includes(k)) && briefWords(q.prompt, 400)
    && Array.isArray(q.choices) && q.choices.length >= 2 && q.choices.length <= 5
    && q.choices.every((s: unknown) => briefWords(s, 160)) && new Set(q.choices).size === q.choices.length
    && (q.recommended === undefined || (typeof q.recommended === 'string' && q.choices.includes(q.recommended)));
}

function rows(raw: unknown, max: number): unknown[] | null {
  if (raw === undefined) return [];
  if (typeof raw !== 'string' || raw.length > MAX_BRIEF_BYTES) return null;
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) && list.length <= max ? list : null;
  } catch { return null; }
}

/** The first questions also travel through the original reply protocol. Both views must agree. */
export function briefDetails(raw: Record<string, unknown>, draft: boolean, original?: Original) {
  const questions = rows(raw.clarifications, maxQuestions), images = rows(raw.targets, maxTargets);
  if (!questions || !images) return null;
  const clarifications: Clarification[] = [], targets: Target[] = [];
  for (const row of questions) {
    if (!isRecord(row)) return null;
    const { answer, deferred: open, ...question } = row;
    if (open !== undefined && (open !== true || answer !== deferred)) return null;
    if (!validQuestion(question) || !briefTextSafe(answer, 400) || (!draft && !answer.trim())) return null;
    clarifications.push({ ...question, answer: answer.trim(), ...(open ? { deferred: true } : {}) });
  }
  if (raw.clarifications !== undefined && original?.questions?.some((q, i) => {
    const row = clarifications[i];
    return !row || row.prompt !== q.prompt || row.answer !== original.answers[i]?.trim()
      || row.recommended !== q.recommended || JSON.stringify(row.choices) !== JSON.stringify(q.choices);
  })) return null;
  for (const row of images) {
    if (!isRecord(row) || Object.keys(row).some((k) => !['kind', 'file', 'hash', 'label', 'points', 'colors'].includes(k))) return null;
    const { kind, file, hash, label, colors } = row;
    if (typeof kind !== 'string' || !interviewImageKinds.includes(kind) || !briefWords(file, 160) || !INTERVIEW_PICTURE.test(file)
      || typeof hash !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(hash)) return null;
    if (label !== undefined && !interviewLabel(label)) return null;
    const points = row.points === undefined ? undefined : interviewPoints(row.points);
    if (points === null) return null;
    if (colors !== undefined && (kind !== 'gameplay' || !Array.isArray(colors) || colors.length > 6 ||
      !colors.every((c: unknown) => typeof c === 'string' && /^#[0-9a-f]{6}$/.test(c)))) return null;
    targets.push({ kind, file, hash, ...(label !== undefined ? { label } : {}), ...(points ? { points } : {}), ...(colors ? { colors } : {}) });
  }
  return { clarifications, targets };
}

function fieldsOf(raw: unknown, original?: Original) {
  if (!isRecord(raw)) return null;
  // Older briefs lack the interview fields. Do not invent choices or change their digests.
  const optional = new Set(['scope', 'controls', 'title', 'styleId', 'styleName', 'styleDescription', 'uiMode', 'loop', 'goal', 'sound', 'reference', 'imagery', 'assets', 'approval']);
  const fields: GameFields = {};
  for (const [key, allowed] of Object.entries(storedOptions)) {
    if (optional.has(key) && !Object.hasOwn(raw, key)) continue;
    const value = raw[key];
    if (typeof value !== 'string' || (!allowed.includes(value) && !(['world', 'camera', 'players'].includes(key) && briefTextSafe(value, 160)))) return null;
    fields[key] = value;
  }
  for (const [key, limit] of Object.entries(limits)) {
    if (optional.has(key) && !Object.hasOwn(raw, key)) continue;
    const value = raw[key];
    if (!briefTextSafe(value, limit)) return null;
    if ((key === 'styleName' || key === 'styleDescription') && !visualText(value)) return null;
    fields[key] = value.trim();
  }
  for (const [key, max] of [['hours', 1000], ['minutes', 10000]] as const) {
    if (key === 'minutes' && fields.length !== 'Custom') continue;
    if (optional.has(key) && !Object.hasOwn(raw, key)) continue;
    const value = raw[key];
    if (typeof value !== 'string' || !(key === 'hours' && value === '') &&
      (!/^\d{1,5}(?:\.\d)?$/.test(value) || Number(value) <= 0 || Number(value) > max)) return null;
    fields[key] = value;
  }
  const details = briefDetails(raw, false, original);
  if (!details) return null;
  for (const key of ['clarifications', 'targets'] as const) {
    if (Object.hasOwn(raw, key)) fields[key] = JSON.stringify(details[key]);
  }
  if (Object.hasOwn(raw, 'portable')) {
    if (!briefTextSafe(raw.portable, portableLimit)) return null;
    try {
      const clean = JSON.stringify(portable(raw.portable));
      if (!briefTextSafe(clean, portableLimit)) return null;
      fields.portable = clean;
    } catch { return null; }
  }
  return fields.pitch && Object.keys(raw).length === Object.keys(fields).length ? { fields, targets: details.targets } : null;
}

/** Existing games can export ideas, but cannot read or overwrite a previous game's interview. */
export function gameBrief(root: string | null): BriefState {
  try {
    if (!root || !beforeBuild(root, readProject(root))) return { editable: false };
    if (linkOnTheWay(root, FILE)) return { editable: false, error: invalid };
    const file = path.join(root, FILE);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return { editable: true, digest: '' };
    if (stat.isFile() && stat.nlink === 1 && stat.size <= MAX_BRIEF_BYTES) {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
      const parsed = fieldsOf(raw);
      if (parsed) {
        const { fields } = parsed;
        const digest = digestOf(fields);
        delete fields.scope;
        delete fields.controls;
        return { editable: true, fields, digest };
      }
    }
  } catch {
    // A malformed or unreadable record must not turn into a new, empty plan.
  }
  return { editable: false, error: invalid };
}

/** Pin only the design choices at the start of a build. Never carry the rest of a mutable draft into the record. */
export function uiChoices(value: unknown) {
  if (!isRecord(value)) return null;
  const { uiMode, styleId, styleName, art } = value;
  if (typeof uiMode !== 'string' || !Object.hasOwn(uiModes, uiMode)) return null;
  const style = typeof styleId === 'string' && styleId ? styleById(styleId)
    : !styleName && typeof art === 'string' && art ? loadAtlas().find((s) => s.name === art) : null;
  return { uiMode, ...(style ? { styleId: style.id } : {}) };
}

/** Resolve the recorded visibility choice against the current art style, including a later style change. */
export function uiPlan(value: unknown, currentStyle?: string) {
  const choice = uiChoices(value);
  const id = currentStyle ?? choice?.styleId;
  const style = id ? styleById(id) : null;
  if (!choice && !style) return null;
  // What the interface can be made of. The gallery title, example HUD, motif and layout describe a different game.
  const ui = style?.ui;
  return {
    ...(choice ? { mode: choice.uiMode, visibility: uiModes[choice.uiMode] } : {}),
    ...(style && ui ? { styleId: style.id, interface: {
      direction: ui.direction, type: ui.type, plate: ui.plate, ink: ui.ink, accent: ui.accent, signal: ui.signal,
    } } : {}),
    guide: 'pixelriver guide interface-design',
  };
}

/** Resolve interface art from the same style as Studio, outside the saved data and its digest. */
export function briefText(fields: GameFields) {
  const style = fields.styleId ? styleById(fields.styleId) : fields.art && !fields.styleName ? loadAtlas().find(s => s.name === fields.art) : null;
  return text(fields, style?.ui.direction);
}

export function gameBriefText(root: string) {
  const state = gameBrief(root);
  return state.editable && state.fields ? briefText(state.fields) : null;
}

type Save = { ok: true; digest: string } | { ok: false; error: string };
export function saveGameBrief(root: string | null, form: URLSearchParams, original?: Original): Save {
  const bad: Save = { ok: false, error: 'Check the brief and remove any secret keys.' };
  const off: Save = { ok: false, error: 'Save is only available before the first build. Copy your plan instead.' };
  if (!root) return off;
  const raw = form.get('fields');
  if (!raw || Buffer.byteLength(raw) > MAX_BRIEF_BYTES || form.getAll('fields').length !== 1 || form.getAll('digest').length !== 1) return bad;
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return bad; }
  const parsed = fieldsOf(input, original);
  if (!parsed) return bad;
  const { fields, targets } = parsed;
  delete fields.scope;
  delete fields.controls;
  try {
    if (!beforeBuild(root, readProject(root))) return off;
    const studio = form.get('action') === 'game-brief';
    let main: Target | undefined;
    for (const t of targets) {
      const image = interviewImage(root, t.file);
      if (image?.hash !== t.hash)
        return { ok: false, error: 'A selected image changed or is missing. Check your targets before sending.' };
      if (!studio || t.kind === 'reference') continue;
      if (image.source !== 'generated' || image.kind !== t.kind || (image.label || '') !== (t.label || ''))
        return { ok: false, error: 'Choose a generated frame for each target. Keep uploads as references.' };
      if (t.kind === 'gameplay') {
        if (main || image.label) return bad;
        main = t;
      }
    }
    // Only Studio's explicit save/send action requires a generated frame. Keep earlier plans,
    // chat drafts and design replies readable without manufacturing a choice on their behalf.
    if (studio) {
      if (!main) return { ok: false, error: 'Choose one generated gameplay frame in Visual target before sending the brief.' };
      // A restored selection may carry an old palette. Never trust colors from the form.
      delete main.colors;
      const bytes = readFileSync(path.join(root, main.file));
      if ('sha256:' + createHash('sha256').update(bytes).digest('hex') !== main.hash) return bad;
      const info = pictureInfo(bytes);
      if (info?.format === 'png' && info.width * info.height <= 8 * 1024 * 1024) {
        try {
          const colors = targetColors(decodePng(bytes));
          if (colors.length) main.colors = colors;
        } catch { /* Preserve a displayable PNG if its encoding needs a browser decoder. */ }
      }
      fields.targets = JSON.stringify(targets);
    }
    // Coordinates, sampled colors and formatting can grow a compact submission.
    if (Buffer.byteLength(JSON.stringify(fields, null, 2)) + 1 > MAX_BRIEF_BYTES) return bad;
    ensureScratch(root, { noLinks: true });
    const scratch = path.join(root, '.pixelriver');
    return withFileLock<Save>(path.join(scratch, 'game-brief.lock'), () => {
      const current = gameBrief(root);
      if (!current.editable) return current.error ? { ok: false, error: current.error } : off;
      const digest = digestOf(fields);
      if (current.digest === digest) return { ok: true, digest };
      if (current.digest !== form.get('digest')) return { ok: false, error: 'Another tab saved a new plan. Copy your edits before refreshing.' };
      writeJsonAtomic(path.join(root, FILE), fields, { tmpDir: scratch });
      return { ok: true, digest };
    }, { waitMs: 500, unlocked: () => { throw new Error('Busy'); } });
  } catch {
    return { ok: false, error: 'Could not save the brief. Try again or copy it for your agent.' };
  }
}

export const GAME_BRIEF_CSS = `
.gb{width:min(1340px,calc(100vw - 48px));max-width:none;max-height:none;margin:auto;padding:0;overflow:hidden;color:var(--text);background:var(--surface-1);border:1px solid var(--line-strong);border-radius:var(--r-lg);box-shadow:var(--pop);font:500 var(--fs-read)/1.45 var(--font-ui)}
.gb.gb-settings{display:flex;flex-direction:column;gap:16px;margin:0 auto;padding:32px 20px 60px;width:min(100%,800px);border:none;border-radius:0;box-shadow:none;background:none}
.gb-settings h2{font-size:var(--fs-head)}
.gb-settings section{border:1px solid var(--line);border-radius:var(--r-lg);padding:20px;background:var(--surface-1)}
.gb-settings a{color:var(--accent-text);align-self:flex-start;text-decoration:none;display:flex;align-items:center;gap:4px;font-size:var(--fs-ui)}
.gb-settings .gb-cards label{padding:16px;gap:8px}
.gb-settings .gb-cards span,.gb-settings legend{font-size:var(--fs-read)}
.gb-settings legend{margin-bottom:12px}
@media(max-width:550px){.gb-settings .gb-cards{grid-template-columns:minmax(0,1fr)}}
.gb::backdrop{background:var(--overlay);backdrop-filter:blur(8px)}
.gb [hidden]{display:none!important}
.gb form{display:flex;flex-direction:column;height:min(890px,calc(100dvh - 48px));margin:0}
.gb header,.gb footer,.gb-actions,.gb summary,.gb-cards span,.gb-welcome,.gb-more,.gb-provider,.gb-brand,.gb-sent{display:flex;align-items:center;gap:10px}
.gb header,.gb footer,.gb-more,.gb summary{justify-content:space-between}
.gb header,.gb footer{flex:none;padding:14px 24px}
.gb header{background:linear-gradient(110deg,var(--accent-soft),transparent 65%)}
.gb-brand>svg,.gb-provider>svg,.gb summary svg,.gb-welcome svg,.gb-sent svg{color:var(--accent-text);flex:none}
.gb h2,.gb h3,.gb p,.gb figure{margin:0}
.gb h2{font-size:var(--fs-title)}
.gb h3{font-size:var(--fs-head);letter-spacing:-.025em;line-height:1.25}
.gb h3:focus{outline:none}
.gb small,.gb-note{display:block;color:var(--muted);font-size:var(--fs-ui);font-weight:450}
.gb .gb-intro small{margin-top:6px}
.gb-modes,.gb-worlds,.gb-idea-tools,.gb-idea-image,.gb-palette,.gb-suggest{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.gb-modes{padding:3px;border-radius:var(--r-md);gap:2px;background:var(--surface-3)}
.gb-modes .btn{min-height:32px;padding:0 18px;border-color:transparent;box-shadow:none;background:none}
.gb-modes .btn[aria-pressed=true],.gb-worlds .btn[aria-pressed=true]{background:var(--surface-1);color:var(--accent-text);border-color:var(--accent-line)}
.gb-concept,.gb-writing,.gb-scope-controls,.gb-dimensions{display:grid;min-width:0;gap:18px;align-content:start}
.gb-concept{grid-template-columns:minmax(0,2fr) minmax(215px,1fr);gap:clamp(18px,3vw,52px)}
.gb-concept:has(.gb-scope:not([hidden])){grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)}
.gb-concept .gb-scope,.gb-dimensions{padding:20px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-2);align-self:start}
.gb-scope{min-width:0}
.gb-worlds .btn{flex:1;min-height:52px}
.gb-scope .gb-cards label{min-width:0;overflow-wrap:anywhere}
.gb-scope .gb-cards span{gap:5px;flex-wrap:wrap}
.gb-idea-image .gb-thumb{height:56px;width:96px}
.gb .gb-sketch canvas{display:block;touch-action:none;cursor:crosshair;width:100%;height:auto;border:1px solid var(--line);margin:16px 0}
.gb .gb-counted{display:grid;grid-template-columns:1fr auto;align-items:baseline}
.gb-counted :is(.gb-assisted,.gb-suggest){grid-column:1/-1}
.gb-counted textarea{field-sizing:content;min-height:4.5em;max-height:30dvh}
.gb-counted textarea[name=loop]{min-height:7.5em;max-height:44dvh}
.gb-counted:has(textarea:invalid) .gb-count{color:var(--rej)}
.gb .gb-being-written textarea{color:var(--muted)}
.gb .gb-suggest:empty,.gb .gb-palette:empty{display:none}
.gb .gb-suggest{justify-content:space-between;color:var(--muted);font-size:var(--fs-small)}
.gb-own{display:grid;gap:6px;color:var(--muted);font-size:var(--fs-ui)}
.gb .gb-more-questions{align-self:start}
.gb .gb-choices{grid-template-columns:minmax(0,1fr)}
.gb .gb-choices .btn{grid-template-columns:minmax(0,1fr) auto auto;align-items:center;gap:12px}
.gb .gb-choices .btn small{padding:2px 8px;border-radius:var(--r-md);background:var(--accent-soft)}
.gb .gb-choices .btn svg{margin-left:auto}
.gb textarea:is(:focus,:focus-visible),.gb input:not([type=radio]):is(:focus,:focus-visible){outline:none;box-shadow:none;border-color:var(--accent-text)}
.gb textarea[name=pitch]{min-height:clamp(118px,21vh,240px)}
.gb .gb-voice .gb-tools{flex-direction:column;align-items:center;right:6px}
.gb:not(.gb-export) .gb-voice .gb-assisted textarea[name=pitch]{padding-right:80px;min-height:140px}
.gb .gb-voice .gb-tools button{min-height:30px}
.gb .gb-worlds .btn[aria-pressed=true]{background:var(--accent-soft);border-color:var(--accent);color:var(--accent-text)}
.gb section:has(.gb-questions),.gb section:has([name=loop]){max-width:940px;margin-inline:auto}
.gb .gb-suggest:has(button:not(.btn-quiet)){padding:14px}
.gb .gb-scope .gb-finish label{min-height:74px}
.gb .gb-scope .gb-finish label span{gap:5px}
.gb .gb-scope .gb-finish svg:last-child{margin-left:auto}
@media(max-width:650px){
 .gb .gb-scope .gb-finish label{min-height:0}
 .gb .gb-concept .gb-scope{padding:0;background:none;border:0}
 .gb .gb-voice .gb-tools{flex-direction:row;top:4px;transform:none}
 .gb:not(.gb-export) .gb-voice .gb-assisted textarea[name=pitch]{min-height:106px;padding-right:125px}
 .gb:not(.gb-export) .gb-voice .gb-assisted:has(.gb-restore:not([hidden])) textarea[name=pitch]{padding-right:160px}
}
.gb .gb-assist,.gb section>*{min-width:0}
.gb .gb-gallery.gb-expanded{max-height:none;overflow:visible;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr))}
.gb .gb-actions{flex-wrap:wrap;justify-content:end;max-width:100%}
.gb .gb-main{container-type:inline-size}
@container (max-width:760px){
 .gb-concept:has(.gb-scope:not([hidden])){grid-template-columns:minmax(0,.92fr) minmax(0,1fr)}
 .gb-concept .gb-scope{padding:14px}
 .gb-concept .gb-scope .gb-cards label{padding:9px}
 .gb-concept textarea[name=pitch]{min-height:105px}
 .gb-concept .gb-finish{grid-template-columns:1fr}
 .gb-concept .gb-scope .gb-finish label{min-height:0;display:grid;grid-template-columns:96px 1fr;align-items:center}
 .gb-concept .gb-finish span>svg:first-child{display:none}
 .gb-concept .gb-finish small{text-align:right}
 .gb-concept .gb-length{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@container (max-width:540px){
 .gb-concept,.gb-concept:has(.gb-scope:not([hidden])){grid-template-columns:minmax(0,1fr)}
 .gb-dimensions{padding:12px}
 .gb .gb-choices .btn{display:flex;flex-wrap:wrap}
}
@media(max-width:800px){
 .gb header{flex-wrap:wrap}
 .gb header>.gb-brand{flex:1}
 .gb header .gb-brand h2,.gb header .gb-brand>svg{display:none}
 .gb .gb-modes .btn{padding:0 10px}
 .gb header .gb-transfer-button{padding:0;width:34px;font-size:0;gap:0}
 .gb header .gb-transfer-button svg{width:16px;height:16px}
 .gb .gb-idea-tools{gap:6px}
}
.gb .gb-transfer{width:min(700px,calc(100vw - 40px));max-height:calc(100dvh - 40px);padding:24px;color:var(--text);background:var(--surface-1);border:1px solid var(--line-strong);border-radius:var(--r-lg);box-shadow:var(--pop);overflow:auto}
.gb-transfer::backdrop{background:var(--overlay);backdrop-filter:blur(6px)}
.gb-transfer>small,.gb-transfer>textarea,.gb-transfer-actions{margin-top:16px}
.gb .gb-transfer textarea{font-family:var(--font-mono,monospace);font-size:var(--fs-ui);min-height:200px;max-height:44dvh}
.gb-transfer-actions{display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap}
.gb nav{display:flex;flex:none;gap:4px;padding:0 20px;overflow:auto;scrollbar-width:thin;border-bottom:1px solid var(--line)}
.gb nav .btn{flex:1;white-space:nowrap;min-height:46px;border:0;border-bottom:2px solid transparent;border-radius:0;background:none;color:var(--muted);box-shadow:none}
.gb nav .btn:hover{color:var(--text);background:var(--surface-2)}
.gb nav .btn[aria-current=step]{border-color:var(--accent);color:var(--accent-text);background:linear-gradient(transparent,var(--accent-soft))}
.gb nav .btn:focus-visible{outline-offset:-3px}
.gb footer{border-top:1px solid var(--line);min-height:72px}
.gb-note{overflow-wrap:anywhere;margin-right:auto}
.gb-actions{flex:none;margin-left:auto}
.gb-actions .btn{min-height:40px}
.gb-scroll{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr)}
.gb-main{overflow:auto;overscroll-behavior:contain;min-width:0;scrollbar-width:thin}
.gb-main{padding:26px 32px}
.gb .gb-single{grid-template-columns:minmax(0,1fr)}
.gb-single .gb-main{width:min(100%,1190px);margin:0 auto;display:flex;flex-direction:column;gap:16px}
.gb-single .gb-main>*{flex:none}
.gb-single .gb-main:has(.gb-sent){max-width:800px}
.gb section,.gb-questions,.gb-review,.gb-connections,.gb-field,.gb-cards label{display:flex;flex-direction:column;gap:18px;min-width:0}
.gb section{width:100%}
.gb figure{position:relative;aspect-ratio:16/9;overflow:hidden;background:var(--well)}
.gb img{width:100%;height:100%;object-fit:cover;display:block}
.gb-pixel{image-rendering:pixelated}
.gb figcaption{position:absolute;left:12px;bottom:12px;background:var(--surface-1);color:var(--text);font-size:var(--fs-small);padding:5px 9px;border-radius:var(--r-md)}
.gb-welcome,.gb-sent{background:var(--accent-soft);border:1px solid var(--accent-line);padding:14px 16px;border-radius:var(--r-lg);gap:16px}
.gb-welcome small,.gb-sent .gb-prose{margin-top:3px;color:var(--text);overflow-wrap:anywhere}
.gb-row,.gb-cards,.gb-choices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.gb-row>[hidden]+.gb-field{grid-column:1/-1}
.gb-field,.gb-cards label,.gb legend{gap:6px;font-weight:600;font-size:var(--fs-ui)}
.gb select,.gb textarea,.gb input:not([type=radio]){min-width:0;width:100%;padding:10px 12px;border:1px solid var(--line-field);color:var(--text);border-radius:var(--r-md);background:var(--well);font:400 var(--fs-read)/1.45 var(--font-ui)}
.gb textarea{resize:vertical}
.gb [name=pitch],.gb-single .gb-field textarea{font-size:var(--fs-long);line-height:1.55;field-sizing:content;min-height:6em;max-height:36dvh}
.gb textarea::placeholder,.gb input::placeholder{color:var(--muted);opacity:1}
.gb fieldset{display:block;margin:0;padding:0;min-width:0;border:0}
.gb legend{padding:0;margin:0 0 8px}
.gb-questions:empty,.gb-note:empty,.gb-connections:empty,.gb section>small:empty{display:none}
.gb .gb-questions legend{font-size:var(--fs-read)}
.gb-choices{gap:8px;flex-wrap:wrap}
.gb-choices{margin-bottom:8px}
.gb-choices .btn{display:grid;gap:2px;min-height:44px;white-space:normal;padding:10px;text-align:left;justify-content:start;overflow-wrap:anywhere}
.gb-choices small{font-size:var(--fs-small);color:var(--accent-text)}
.gb-cards{gap:8px}
.gb-finish{grid-template-columns:repeat(3,minmax(0,1fr))}
.gb-length{grid-template-columns:repeat(4,minmax(0,1fr))}
.gb-cards label{position:relative;gap:4px;border:1px solid var(--line-field);border-radius:var(--r-md);padding:12px;background:var(--well);cursor:pointer}
.gb-cards label:hover{background:var(--surface-3)}
.gb-cards label:has(:checked),.gb [aria-pressed=true]{color:var(--accent-text);background:var(--accent-soft);border-color:var(--accent-line);box-shadow:inset 0 0 0 1px var(--accent-line)}
.gb-cards label:has(:focus-visible){outline:2px solid var(--focus);outline-offset:2px}
.gb-cards span>svg:last-child{margin-left:auto}
.gb-cards label:not(:has(:checked)) span>svg:last-child{visibility:hidden}
.gb-cards input{position:absolute;inset:0;opacity:0;cursor:pointer;margin:0;width:100%;height:100%}
.gb .gb-quick-ui summary{font-weight:600;min-height:44px}
.gb-quick-ui[open] summary svg{transform:rotate(180deg)}
.gb-quick-ui .gb-uiMode{grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr))}
.gb .gb-ui-choices .gb-uiMode{grid-template-columns:repeat(auto-fit,minmax(min(310px,100%),1fr));gap:14px}
.gb .gb-ui-choices .gb-uiMode label{display:grid;grid-template-columns:minmax(68px,25%) minmax(0,1fr);grid-template-rows:auto 1fr;padding:14px;gap:5px 14px}
.gb-ui-sketch{width:100%;align-self:center;grid-row:1/-1;border-radius:var(--r-md);border:1px solid var(--line);background:var(--surface-1);color:var(--muted)}
.gb-ui-choices label:has(:checked) .gb-ui-sketch{color:var(--accent-text);border-color:var(--accent-line)}
.gb-quick-ui .gb-ui-sketch{display:none}
@container(max-width:430px){
 .gb .gb-ui-choices .gb-uiMode{gap:8px}
 .gb .gb-ui-choices .gb-uiMode label{padding:10px;gap:2px 10px}
}
.gb-ui-choices .gb-uiMode span{font-size:var(--fs-read)}
.gb-ui-pair{display:flex;align-items:center;flex-wrap:wrap;gap:12px;padding:16px;background:var(--surface-2);border-radius:var(--r-lg)}
.gb-ui-pair>div{flex:1 1 350px}
.gb-ui-pair small{margin-top:4px}
.gb .gb-ui-pair .sty-ui-button{min-height:44px}
.gb-style-head,.gb-style-tools{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.gb-style-head .gb-more{margin:0}
.gb-style-head b{font-size:var(--fs-ui);color:var(--muted);font-weight:500}
.gb-style-tools>details{flex:1 1 252px}
.gb-style-tools>details[open]{flex-basis:100%}
.gb-style-tools>details:not(.gb-style){font-size:var(--fs-ui);padding:8px 12px}
.gb section:has(.gb-style-head){gap:14px}
.gb .gb-style{padding:12px 14px;border-radius:var(--r-lg);border:1px solid var(--accent-text);background:var(--accent-soft)}
.gb-style summary span{display:grid;gap:3px;flex:1;min-width:0}
.gb-style summary b{color:var(--accent-text)}
.gb-style-body,.gb-style-result{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;overflow-wrap:anywhere}
.gb-style-body{padding-top:12px}
.gb-style-body>.btn{justify-self:start}
.gb-style [role=status]:empty,.gb-style-result:empty{display:none}
.gb-style .gb-attach>div{display:flex;align-items:center;gap:3px}
.gb-style-result{background:var(--surface-1);padding:12px;border-radius:var(--r-lg)}
.gb-style-result .gb-thumb{max-height:36dvh;aspect-ratio:16/9}
.gb-style-result b{font-size:var(--fs-read)}
.gb-gallery{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.gb-gallery.gb-expanded{max-height:320px;overflow:auto;scrollbar-width:thin;padding:4px}
.gb-look{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}
.gb-gallery [data-style]{padding:0;position:relative;overflow:hidden;border:1px solid var(--line-field);border-radius:var(--r-lg);color:var(--text);background:var(--well);text-align:left;cursor:pointer;font:600 var(--fs-ui)/1.4 var(--font-ui)}
.gb-gallery .sty-ui-button{min-height:36px;box-shadow:none;border:0;color:var(--accent-text);background:var(--surface-2);font-size:var(--fs-ui);padding:0 6px}
.gb-gallery .sty-ui-button:hover{background:var(--accent-soft)}
@media(pointer:coarse){.gb-gallery .sty-ui-button{min-height:44px}}
.gb-gallery button:hover{border-color:var(--accent)}
.gb-gallery img{aspect-ratio:2.1;height:auto}
.gb-gallery:not(.gb-expanded) img{max-height:clamp(84px,100dvh - 504px,230px)}
.gb-gallery span{display:block;padding:6px 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gb-gallery svg{display:none;position:absolute;top:6px;right:6px;background:var(--surface-1);border-radius:var(--r-pill)}
.gb-gallery [aria-pressed=true] svg{display:block}
.gb-gallery button[aria-pressed=true]{outline:2px solid var(--accent);outline-offset:-2px}
.sty-ui-preview{width:min(960px,96vw);max-width:none;max-height:94dvh;overflow:auto;overscroll-behavior:contain;padding:0;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--pop);color:var(--text);font:500 var(--fs-read)/1.5 var(--font-ui);margin:auto}
.sty-ui-preview::backdrop{background:var(--overlay)}
.sty-ui-preview .sty-ui-head{display:flex;align-items:center;gap:12px;justify-content:space-between;position:sticky;top:0;padding:10px 16px;border-bottom:1px solid var(--line);background:var(--surface-1)}
.sty-ui-preview .sty-ui-head h3{font-size:var(--fs-read);margin:0}
.sty-ui-head .btn{min-height:44px;min-width:44px}
.sty-ui-content{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;padding:14px}
.sty-ui-image{overflow:auto;border-radius:var(--r-md);overscroll-behavior-inline:contain}
.sty-ui-image button{display:block;width:100%;background:none;padding:0;border:0;cursor:zoom-in}
.sty-ui-image button:focus-visible{outline-offset:-4px}
.sty-ui-image button[aria-pressed=true]{width:max(130%,960px);cursor:zoom-out}
.sty-ui-preview .sty-ui-content img{display:block;width:100%;height:auto;aspect-ratio:32/9;object-fit:contain}
.sty-ui-content dl{display:grid;grid-template-columns:auto minmax(0,1fr);margin:0;gap:8px 16px;font-size:var(--fs-ui)}
.sty-ui-content dt{color:var(--accent-text);font-weight:600}
.sty-ui-content dd{margin:0;overflow-wrap:anywhere}
.gb-connections{gap:8px}
.gb-provider{padding:10px 0;border-top:1px solid var(--line);font-size:var(--fs-ui)}
.gb-provider>:last-child{margin-left:auto;flex:none}
.gb-provider>:only-child,.gb-openai>.gb-provider:first-child>:last-child{margin-left:0;flex:auto}
.gb-openai{border-top:1px solid var(--line);padding-bottom:10px}
.gb-openai>.gb-provider:first-child{border:0}
.gb .gb-way{margin-left:26px;gap:16px;flex-direction:row;align-items:center}
.gb-way b{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.gb-way small{display:block;line-height:1.45}
.gb-way select{width:auto;max-width:50%}
.gb-openai [role=status]{display:block;margin:0 0 8px 26px;color:var(--text)}
.gb-openai [role=status]:empty{display:none}
.gb summary{list-style:none;font-weight:600;cursor:pointer}
.gb summary::-webkit-details-marker{display:none}
.gb .gb-review,.gb section:has(.gb-review){gap:14px;overflow-wrap:anywhere}
.gb-review-grid,.gb-review-choices,.gb-tiles,.gb-review-card{display:grid;min-width:0;gap:12px}
.gb-review-grid{grid-template-columns:minmax(0,1fr);gap:clamp(12px,2vw,28px)}
.gb-review-choices{grid-template-rows:1fr auto auto}
.gb-tiles{grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:1fr}
.gb-review-card{--tone:var(--accent-text);grid-template-columns:auto minmax(0,1fr) auto;align-items:center;text-align:left;min-height:80px;padding:14px;cursor:pointer;background:linear-gradient(120deg,transparent,color-mix(in srgb,var(--tone) 6%,transparent)),var(--surface-1);border:1px solid var(--line);border-radius:var(--r-lg);font:inherit;color:var(--text)}
.gb-review-0,.gb-review-1{--tone:var(--info)}
.gb-review-6,.gb-review-3{--tone:var(--live)}
.gb-decisions{display:grid;gap:6px}
.gb .gb-decision-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:12px;align-items:center;min-height:42px;height:auto;padding:8px 12px;font-size:var(--fs-ui);white-space:normal;overflow-wrap:anywhere;text-align:left}
.gb-decision-row span{color:var(--muted)}
.gb-decision-row svg{width:14px}
@media(max-width:640px){.gb .gb-decision-row{grid-template-columns:minmax(0,1fr) auto;gap:4px}.gb-decision-row b{grid-row:2}.gb-decision-row svg{grid-column:2;grid-row:1/3}}
.gb-review-9{grid-column:1/-1}
.gb-review-card>svg:first-child{color:var(--tone);width:20px;height:20px}
.gb-review-card>svg:last-child{color:var(--muted);width:14px}
.gb-review-card:is(:hover,:focus-visible){background:var(--surface-2);border-color:var(--tone)}
.gb-review-card b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:3px;font-weight:650;line-height:1.32;overflow-wrap:anywhere}
.gb-edit-links{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.gb-review>details{border-top:1px solid var(--line);padding-top:12px}
.gb-review>details summary{color:var(--muted);font-size:var(--fs-ui)}
.gb-review>details[open] summary svg{transform:rotate(180deg)}
.gb-review pre{margin:12px auto 0;max-width:82ch;white-space:pre-wrap;overflow-wrap:anywhere;font:400 var(--fs-read)/1.7 var(--font-ui)}
.gb-review pre strong{color:var(--accent-text)}
@container(min-width:554px){
 .gb-review-grid:has(.gb-chosen){grid-template-columns:minmax(0,clamp(38%,100dvh - 230px,50%)) minmax(0,1fr)}
}
@container(min-width:554px) and (max-width:735px){
 .gb-review-grid:has(.gb-chosen){grid-template-columns:minmax(0,40%) minmax(0,1fr)}
 .gb .gb-review-card{padding:8px;gap:5px}
 .gb .gb-review-card small{font-size:var(--fs-small)}
}
@container(max-width:930px){
 .gb-review-card{gap:7px;padding:10px;min-height:70px;grid-template-columns:auto minmax(0,1fr)}
 .gb-review-card>svg:last-child{display:none}
 .gb-review-card>svg:first-child{width:16px;height:16px}
 .gb-review-choices,.gb-tiles{gap:8px}
}
@container(max-width:440px){
 .gb-review-card{padding:8px;font-size:var(--fs-ui)}
 .gb-review-card small{font-size:var(--fs-small)}
}
.gb-cover,.gb-steps,.gb-steps span,.gb-pending{display:flex;align-items:center;gap:12px}
.gb-cover{background:linear-gradient(110deg,var(--accent-soft),var(--surface-2));border-radius:var(--r-lg);overflow:hidden;flex:none}
.gb-cover figure{width:35%;max-height:112px;flex:none}
.gb-cover div{min-width:0;overflow-wrap:anywhere;padding:14px}
.gb-cover b{font-size:var(--fs-title);overflow-wrap:anywhere}
.gb-steps span{flex:1;gap:8px;font-size:var(--fs-ui);padding:10px 0;border-bottom:2px solid var(--line-strong)}
.gb-steps .gb-next{color:var(--accent-text);border-color:var(--accent)}
.gb-pending{justify-content:space-between;flex-wrap:wrap}
.gb-again{display:flex;align-items:center;gap:8px;width:max-content;max-width:100%;margin:0 0 14px;padding:6px 12px;border:1px solid var(--edt-line);border-radius:var(--r-pill);background:var(--edt-soft);color:var(--edt);font-weight:600}
.gb-pending:empty{display:none}
.gb-pending a{text-decoration:none}
.gb-single p{margin:6px 0}
.gb-decision{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;align-items:start}
.gb-plan{min-width:0;padding:18px 22px;border-radius:var(--r-lg);border:1px solid var(--line);background:var(--surface-1)}
.gb-reply{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
@container(min-width:554px){
 .gb-decision{grid-template-columns:minmax(0,1.6fr) minmax(206px,1fr)}
 .gb-reply .gb-cover{flex-direction:column;align-items:stretch;gap:0}
 .gb-reply .gb-cover figure{width:100%;max-height:clamp(122px,100dvh - 490px,265px)}
}
@container(max-width:705px){
 .gb-plan{padding:12px}
 .gb-decision{gap:12px}
}
.gb-plan .gb-prose{line-height:1.48}
.gb .gb-plan .gb-prose>*+*{margin-top:.45em}
.gb .gb-plan .gb-prose>:is(h4,h5):not(:first-child){margin-top:1em}
.gb-prose{min-width:0;font-weight:400;line-height:1.6;overflow-wrap:anywhere}
.gb .gb-prose>*{margin:0}
.gb .gb-prose>*+*{margin-top:.65em}
.gb .gb-prose h4,.gb .gb-prose h5{font-weight:700;line-height:1.3;text-wrap:balance;letter-spacing:-.015em}
.gb .gb-prose h4{font-size:1.22em}
.gb .gb-prose h5{font-size:1.05em;color:var(--accent-text)}
.gb .gb-prose>*+h4,.gb .gb-prose>*+h5{margin-top:1.15em}
.gb .gb-prose h5+*{margin-top:.3em}
.gb .gb-prose strong,.gb .gb-prose li::marker{font-weight:650;color:var(--info)}
.gb-prose ul,.gb-prose ol{padding-left:1.6em}
.gb-prose li+li{margin-top:.3em}
.gb-prose code{padding:1px 4px;border-radius:var(--r-sm);background:var(--surface-3);color:var(--code);font:500 .92em/1.45 var(--font-code)}
.gb .gb-talk{margin-left:auto;gap:7px}
.gb-talk[aria-expanded=true],.gb-talk.gb-unread{color:var(--accent-text);border-color:var(--accent-line);background:var(--accent-soft)}
.gb-talk.gb-unread::before,.gb-talk.gb-waiting::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--live)}
.gb-talk.gb-waiting::before{background:var(--muted)}
.gb-chatting .gb-scroll{grid-template-columns:minmax(0,1fr) minmax(350px,36%)}
.gb-chat{display:flex;flex-direction:column;min-width:0;min-height:0;gap:10px;padding:16px;border-left:1px solid var(--line);background:var(--surface-2);font-size:var(--fs-ui);overflow:auto;overscroll-behavior:contain}
.gb-chat-head,.gb-composer label{display:flex;align-items:center;gap:8px}
.gb-chat-head svg{color:var(--accent-text)}
.gb-chat-head small{margin-left:auto}
.gb-log{flex:1;min-height:92px;overflow:auto;scrollbar-width:thin;overscroll-behavior:contain;overflow-wrap:anywhere}
.gb-log:empty{min-height:0}
.gb-chat .gb-starters{display:grid;gap:10px;margin:auto 0;padding:6px 0 12px}
.gb-starters b{font-size:var(--fs-read)}
.gb-starters .btn{white-space:normal;text-align:left;justify-content:start;padding:8px 10px}
.gb-starters svg{flex:none;color:var(--accent-text)}
.gb-turn{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin:6px 4px 12px 0}
.gb-message{justify-self:end;max-width:94%;white-space:pre-wrap;padding:9px 13px;border-radius:var(--r-lg) var(--r-lg) 3px var(--r-lg);background:var(--accent-soft);color:var(--accent-text)}
.gb-answer{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
.gb-patch{display:grid;gap:8px;background:var(--surface-1);border:1px solid var(--line);padding:12px;border-radius:var(--r-lg)}
.gb-patch>div{display:grid;grid-template-columns:minmax(0,1fr);gap:2px}
.gb-patch>div>div{display:flex;align-items:center;flex-wrap:wrap;gap:2px 6px}
.gb-patch svg{flex:none;color:var(--muted)}
.gb-patch del{color:var(--muted)}
.gb-patch strong{color:var(--accent-text);font-weight:600}
.gb-patch button{justify-self:start;margin-top:3px}
.gb-chat-status{font-size:var(--fs-ui);overflow-wrap:anywhere}
.gb-chat-status .gb-more{flex-wrap:wrap;gap:4px}
.gb-composer{background:var(--well);border:1px solid var(--line-field);padding:10px;border-radius:var(--r-lg)}
.gb-composer:focus-within{border-color:var(--accent-line)}
.gb .gb-composer textarea{padding:0;resize:none;border:0;background:none;outline-offset:3px}
.gb-assisted{position:relative;display:flex;min-width:0;align-items:center}
.gb label[for]{align-self:flex-start}
.gb:not(.gb-export) .gb-assisted :is(input,textarea){padding-right:50px}
.gb:not(.gb-export) .gb-assisted:has(.gb-restore:not([hidden])) :is(input,textarea){padding-right:84px}
.gb-tools{display:flex;position:absolute;right:3px;top:50%;transform:translateY(-50%);gap:2px}
.gb-export .gb-tools{display:none}
.gb-composer .gb-tools{right:-5px}
.gb-fill,.gb-restore{display:grid;place-items:center;cursor:pointer;border:0;background:transparent;width:40px;height:42px;color:var(--muted);border-radius:var(--r-md);padding:0}
.gb-fill .ic{box-sizing:content-box;width:19px;height:19px;padding:6px;border:1px solid var(--accent-line);border-radius:10px;color:var(--text);background:linear-gradient(130deg,var(--accent-soft),var(--live-soft,var(--surface-3)))}
.gb-fill .ic path:first-child{fill:currentColor;stroke-width:1}
.gb-fill .ic path:not(:first-child){stroke:var(--live)}
.gb-fill:not(:disabled):hover .ic,.gb-fill:focus-visible .ic{border-color:var(--accent-text);background:var(--accent-soft)}
.gb-fill:disabled{opacity:.5;cursor:wait}
.gb-restore{width:32px}
.gb-restore:hover{color:var(--accent-text)}
.gb-ideas{width:min(536px,calc(100vw - 28px));max-width:none;max-height:calc(100dvh - 40px);color:var(--text);background:var(--surface-1);border:1px solid var(--line-strong);border-radius:var(--r-lg);box-shadow:var(--pop);padding:20px;margin:auto;overflow-wrap:anywhere;overscroll-behavior:contain}
.gb-ideas::backdrop{background:var(--overlay)}
.gb-ideas-head{display:flex;gap:6px;align-items:center}
.gb-ideas-head>div{margin-right:auto;min-width:0}
.gb-ideas-head .btn{flex:none}
.gb-ideas-head small{color:var(--live)}
.gb-original:not(:empty){color:var(--muted);margin-top:14px;white-space:pre-wrap;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.gb-suggestions{display:grid;gap:10px;margin-top:16px}
.gb-suggestions .gb-more{flex-wrap:wrap}
.gb-suggestions .gb-idea{display:flex;justify-content:space-between;text-align:left;line-height:1.45;white-space:pre-wrap;font-size:var(--fs-read);font-weight:500;padding:14px;min-height:56px;border-color:var(--line);background:var(--surface-2)}
.gb-suggestions .gb-idea:hover,.gb-suggestions .gb-idea:focus-visible{border-color:var(--live);background:var(--surface-3)}
.gb-suggestions .gb-idea svg{color:var(--live);flex:none}
.gb .gb-composer input[type=checkbox]{width:16px;height:16px;margin:0;padding:0;accent-color:var(--accent)}
.gb-composer label{cursor:pointer;color:var(--muted)}
.gb-composer .gb-more{gap:6px;flex-wrap:wrap;margin-top:7px}
.gb-composer .gb-more button:last-child{margin-left:auto}
.gb-trail,.gb-kinds,.gb-attach,.gb-gen,.gb-art-info,.gb-also,.gb-candidate>div,.gb-chosen{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.gb-trail .btn{padding:0;border-radius:50%;width:30px;height:30px;min-width:0;min-height:0}
.gb-trail .btn.gb-done{color:var(--live);background:var(--surface-2)}
.gb-trail .btn[aria-current=step]{color:var(--text);background:var(--accent-soft);border-color:var(--accent-text)}
.gb-trail small{margin-left:4px}
.gb-questions .gb-choices{display:flex;flex-direction:column;gap:10px;margin-bottom:14px}
.gb-choices .btn{display:flex;justify-content:flex-start;padding:15px 18px;font-size:var(--fs-read);gap:10px;background:var(--surface-2);line-height:1.4}
.gb-choices .btn svg{margin-left:auto;visibility:hidden;flex:none;color:var(--live)}
.gb-choices .btn[aria-pressed=true] svg{visibility:visible}
.gb-choices .btn[aria-pressed=true],.gb-kinds .btn[aria-pressed=true],.gb-candidate .btn[aria-pressed=true]{color:var(--accent-text);background:var(--accent-soft);border-color:var(--accent-text)}
.gb-checkpoint{display:grid;gap:12px;justify-items:start}
.gb-checkpoint button:not(.btn){display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;border:0;border-top:1px solid var(--line);background:none;padding:12px 0 0;text-align:left;color:var(--text);font:inherit;cursor:pointer;overflow-wrap:anywhere}
.gb-checkpoint button:not(.btn):hover{color:var(--accent-text)}
.gb-checkpoint button svg{flex:none}
.gb-targets,.gb-options,.gb-image-work,.gb-image-tools,.gb-drawer,.gb-extras{display:grid;gap:12px;grid-template-columns:minmax(0,1fr);align-content:start}
.gb-targets{container:target / inline-size}
.gb-image-work{align-items:start}
.gb-drawer{gap:6px;font-weight:600;font-size:var(--fs-ui)}
.gb-gen{justify-content:space-between}
.gb-order{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px 12px;background:var(--surface-2);border-top:1px solid var(--line);padding:6px 16px;font-size:var(--fs-ui)}
.gb-order .gb-elapsed{font-variant-numeric:tabular-nums;color:var(--accent-text)}
.gb .gb-actions[data-offer=true] small{min-width:0;overflow-wrap:anywhere;line-height:1.3;text-align:right}
.gb .gb-actions[data-offer=true]{flex:1 1 auto}
.gb .gb-actions[data-offer=true] .btn,.gb .gb-gen .gb-generate{white-space:normal;line-height:1.3;padding-block:6px}
.gb-image-tools .gb-attach{padding-top:12px;border-top:1px solid var(--line)}
@container target (min-width:554px){
 .gb-image-work{grid-template-columns:minmax(0,1.75fr) minmax(245px,1fr);gap:20px}
 .gb-image-work textarea{min-height:80px}
 .gb-image-tools .gb-attach .btn{order:1}
}
@container target (min-width:554px) and (max-width:1050px){
 .gb-image-work{grid-template-columns:minmax(0,1fr) minmax(248px,42%);gap:14px}
 .gb-image-tools .gb-attach .btn{padding:0 8px}
 .gb-image-tools .gb-gen small{flex:1 1 92px;line-height:1.35}
 .gb-image-tools .gb-attach .gb-thumb{width:42px}
}
@container target (min-width:554px) and (max-width:725px){
 .gb-image-tools .gb-attach .btn{font-size:0;gap:0;min-width:38px}
 .gb-image-tools .gb-gen .btn{padding-inline:8px;font-size:var(--fs-small)}
}
.gb-attach select{width:auto;max-width:100%;flex:1}
.gb-attach .gb-thumb{width:54px;height:38px}
.gb-art-info{color:var(--live);font-size:var(--fs-ui)}
.gb-art-info:empty,.gb-options:empty,.gb-gen:empty{display:none}
.gb-extras:empty{display:none}
.gb-frame-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(136px,100%),1fr));gap:6px}
.gb-extra{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:1fr auto}
.gb-extra label{display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;font-size:var(--fs-small);padding:5px 0}
.gb .gb-extra input[type=checkbox]{width:16px;height:16px;flex:none;margin:0;padding:0;accent-color:var(--accent)}
.gb .gb-extra input[type=checkbox]:focus-visible{outline:2px solid var(--accent-text);outline-offset:2px}
.gb .gb-frame-rules{margin-top:8px;color:var(--text);overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}
.gb-frame{display:grid;grid-template-columns:40px minmax(0,1fr);gap:1px 6px;align-content:center;text-align:left;min-width:0;padding:6px;background:var(--surface-1);border-radius:var(--r-md);cursor:pointer;border:1px solid var(--line-strong);font:600 var(--fs-ui)/1.3 var(--font-ui);color:var(--text);overflow-wrap:anywhere}
.gb-frame:hover{border-color:var(--accent-text)}
.gb .gb-frame img,.gb-frame>svg{grid-row:1 / 3;align-self:center;width:100%;height:34px;object-fit:contain;border-radius:var(--r-sm);background:var(--well)}
.gb-frame>svg{padding:8px;color:var(--muted)}
.gb-frame small{font-size:var(--fs-small)}
.gb-frame[aria-pressed=true] small{color:var(--accent-text)}
.gb-frame>span:last-child{grid-row:1 / 3;align-self:center}
.gb .gb-image-tools .gb-gen .gb-generate{flex:1 1 auto;max-width:100%}
.gb-image-tools .gb-attach select{min-width:98px}
.gb-image-tools .gb-gen small{overflow-wrap:anywhere}
.gb .gb-image-tools .gb-attach{padding-top:8px}
.gb .gb-pick-tip{margin-top:5px}
.gb-candidate .gb-take-actions{justify-content:center}
.gb-take-actions .btn{flex:1 1 110px;min-height:38px}
.gb-candidate .gb-mark{background:var(--surface-2);color:var(--accent-text);border-color:var(--accent-line)}
.gb .gb-candidate .gb-palette,.gb .gb-chosen .gb-palette{display:flex;flex-wrap:nowrap;gap:0;border-radius:var(--r-sm);overflow:hidden;margin-top:7px}
.gb .gb-candidate .gb-palette span,.gb .gb-chosen .gb-palette span{height:9px;flex:1;border:none;border-radius:0}
.gb-target-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 16px;overflow-wrap:anywhere}
.gb-target-head .gb-art-info{flex:1 1 215px}
.gb-kinds{margin-left:auto}
.gb-kinds:empty{display:none}
.gb .gb-setup,.gb-markup{padding:0;margin:auto;max-width:none;max-height:none;border-radius:var(--r-lg);color:var(--text);background:var(--surface-1);border:1px solid var(--line-strong);box-shadow:var(--pop)}
.gb .gb-setup{width:min(640px,calc(100vw - 28px));max-height:calc(100dvh - 32px);padding:22px 26px 0;overscroll-behavior:contain;scrollbar-width:thin}
.gb .gb-setup>small{margin:6px 0 16px;line-height:1.5}
.gb-setup section{gap:12px}
.gb-setup section>[role=status]:empty{display:none}
.gb-setup .gb-provider{padding:8px 0}
.gb-setup .gb-connections{gap:4px}
.gb-setup-end{display:flex;align-items:center;gap:12px;justify-content:space-between;padding:16px 0;margin-top:16px;border-top:1px solid var(--line);background:var(--surface-1);position:sticky;bottom:0}
.gb-setup-end button{flex:none}
.gb-setup::backdrop,.gb-markup::backdrop{background:var(--overlay);backdrop-filter:blur(3px)}
.gb-markup{width:min(1400px,calc(100vw - 40px));height:min(890px,calc(100dvh - 40px));overflow:hidden;--panel-w:clamp(315px,28vw,395px);--top-h:56px}
.gb-markup .snap .sec[hidden]{display:none}
.gb-markup .snap .field-label,.gb-markup .snap .pt-ta{font-family:var(--font-ui)}
.gb-markup .shead h2{margin:0}
.gb nav .btn{min-width:max-content}
.gb-thumb{display:block;padding:0;border:none;background:var(--well);width:100%;border-radius:var(--r-lg);overflow:hidden;cursor:zoom-in}
.gb .gb-thumb img,.gb .gb-cover img{object-fit:contain}
.gb-candidate .gb-thumb,.gb-drawing,.gb-style-sample{max-height:clamp(165px,100dvh - 478px,458px);aspect-ratio:16/9}
.gb-candidate:has(.gb-versions) .gb-thumb{max-height:clamp(144px,100dvh - 512px,408px)}
.gb .gb-style-sample{border-radius:var(--r-lg)}
.gb-style-sample figcaption{position:absolute;left:12px;bottom:12px;max-width:calc(100% - 24px);padding:4px 8px;background:var(--surface-1);color:var(--text);font-size:var(--fs-ui);border-radius:var(--r-md)}
.gb-candidate>div{margin:10px 0 0}
.gb-candidate:has(.gb-pick[aria-pressed=true]) .gb-thumb{outline:2px solid var(--live)}
.gb-candidate .gb-versions{flex-wrap:nowrap;overflow-x:auto;padding:4px;scrollbar-width:thin;position:relative}
.gb .gb-compare{width:min(1320px,calc(100vw - 32px));max-width:none;height:fit-content;max-height:calc(100dvh - 40px);padding:0 18px 18px;margin:auto;overflow:auto;color:var(--text);background:var(--surface-1);border:1px solid var(--line-strong);border-radius:var(--r-lg)}
.gb-compare::backdrop{background:var(--overlay)}
.gb-compare-head{display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;background:var(--surface-1);padding:14px 0;z-index:1}
.gb-compare-head button{background:var(--surface-1);border:1px solid var(--line);color:var(--text);border-radius:var(--r-md);width:44px;height:44px;display:grid;place-items:center;cursor:pointer}
.gb-grid-picks{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr))}
@media(max-width:600px){.gb-grid-picks{grid-template-columns:repeat(2,minmax(0,1fr))}}
.gb :is(.gb-versions,.gb-grid-picks) button{position:relative;padding:0;border:0;border-radius:var(--r-md);overflow:hidden;cursor:pointer;aspect-ratio:16/9;background:var(--well);scroll-margin-block:75px 8px}
.gb-grid-picks button{width:100%;max-height:38dvh}
.gb .gb-grid-picks img{object-fit:contain}
.gb-versions button{width:84px;flex:none}
@container target (min-width:865px){
 .gb-versions button{width:clamp(56px,5cqw,84px)}
}
.gb :is(.gb-versions,.gb-grid-picks) span{position:absolute;bottom:3px;left:3px;padding:2px 6px;background:var(--surface-1);color:var(--text);border-radius:var(--r-md);font:600 var(--fs-small) var(--font-ui)}
.gb :is(.gb-versions,.gb-grid-picks) svg{position:absolute;right:4px;top:4px;background:var(--surface-1);color:var(--live);border-radius:50%}
.gb :is(.gb-versions,.gb-grid-picks) [aria-pressed=true]{outline:2px solid var(--accent-text);outline-offset:1px}
.gb .gb-drawing{display:grid;align-content:center;justify-items:center;gap:6px;width:100%;min-height:140px;border-radius:var(--r-lg);background:linear-gradient(135deg,var(--accent-soft),var(--well));margin:0;text-align:center}
.gb .gb-empty-frame{border:1px dashed var(--line-strong);background:var(--well)}
.gb-empty-frame svg{color:var(--accent-text)}
.gb-wave{display:flex;align-items:center;gap:4px;height:44px;margin-bottom:10px;color:var(--accent-text)}
.gb-wave i{width:6px;height:6px;background:currentColor;border-radius:2px}
.gb-wave i:nth-child(4n+1){color:var(--live)}
.gb-wave i:nth-child(4n+2){animation-delay:-.3s}
.gb-wave i:nth-child(4n+3){animation-delay:-.6s}
.gb-wave i:nth-child(4n+4){animation-delay:-.9s}
@keyframes gb-drawing{0%,100%{transform:translateY(12px)}50%{transform:translateY(-12px)}}
@media(prefers-reduced-motion:no-preference){.gb-wave i{animation:gb-drawing 1.2s ease-in-out infinite}}
.gb-annotations{background:var(--surface-2);border-radius:var(--r-md);padding:8px;font-size:var(--fs-ui)}
.gb-annotations p{width:100%;overflow-wrap:anywhere}
.gb-annotations p:only-of-type{width:auto;flex:1 1 160px}
.gb-annotations b{margin-right:8px;color:var(--accent-text)}
.gb .gb-also{display:block;font-size:var(--fs-ui)}
.gb-also>div{display:flex;flex-wrap:wrap;gap:8px;padding-top:10px}
.gb-also b,.gb-also small{width:100%}
.gb-also .btn{white-space:normal;overflow-wrap:anywhere;text-align:left}
.gb-also [aria-pressed=true]{color:var(--live);border-color:var(--live)}
.gb .gb-also select{width:auto;padding:6px 8px;font-size:var(--fs-ui)}
.gb-chosen{align-items:flex-start}
.gb-chosen>div{flex:1 1 146px;min-width:0;display:grid;grid-template-columns:58px minmax(0,1fr);align-items:center;gap:0 8px;overflow-wrap:anywhere}
.gb-frame-label{display:flex;align-items:center;justify-content:space-between;gap:4px}
.gb-frame-label button{flex:none}
.gb-chosen>div:first-child{flex-basis:100%;grid-template-columns:auto minmax(0,1fr) auto}
.gb-chosen>div:first-child>.gb-frame-label{grid-area:2 / 1}
.gb .gb-chosen>div:first-child>.gb-palette{grid-area:2 / 2;margin:0}
.gb-chosen>div:first-child>.gb-frame-label small{color:var(--text);font-weight:600}
.gb-chosen>div:first-child>.gb-thumb{grid-column:1 / -1;width:100%;height:auto;aspect-ratio:16/9;max-height:clamp(142px,100dvh - 442px,395px)}
.gb-chosen>div:not(:first-child)>.gb-thumb{grid-row:1 / 3;height:46px;border-radius:var(--r-md)}
.gb-chosen>div:not(:first-child)>small{grid-column:2}
.gb-chosen>div>small{font-size:var(--fs-small)}
.gb-zoom{width:max-content;min-width:96px;min-height:96px;max-width:94vw;padding:0;border:0;background:var(--well);border-radius:var(--r-lg);text-align:center}
.gb-zoom::backdrop{background:var(--overlay)}
.gb .gb-zoom img{max-width:94vw;max-height:88dvh;width:auto;height:auto;object-fit:contain}
.gb .gb-zoom button,.gb-cover figure button{position:absolute;right:10px;top:10px;background:var(--surface-1)}
.gb-cover figure button{inset:0;opacity:0;cursor:zoom-in}
.gb-cover figure button:focus-visible{opacity:1}
@media(max-width:1120px){.gb nav .btn svg{display:none}}
@media(max-width:570px){.gb-brand>svg,.gb .gb-talk svg{display:none}.gb-brand{gap:4px;flex-wrap:wrap}.gb .gb-brand h2{font-size:var(--fs-read)}.gb-choices .btn{flex-wrap:wrap}.gb .gb-talk{white-space:nowrap}}
@media(prefers-reduced-motion:no-preference){
 .gb section,.gb figure{animation:gb-reveal .2s ease-out}
 @keyframes gb-reveal{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
}
@media(max-width:960px){
 .gb nav .btn{padding:0 10px}
 .gb-scroll{grid-template-columns:minmax(0,1fr)}
 .gb-chatting .gb-main,.gb-chatting nav,.gb-chatting footer{display:none}
 .gb-chatting .gb-scroll{grid-template-columns:minmax(0,1fr)}
 .gb-chat{border-left:0;border-top:1px solid var(--line);padding-inline:max(16px,calc((100% - 580px)/2))}
}
@media(max-width:800px){
 .gb .gb-actions[data-offer=true] .btn{padding-inline:10px}
 .gb nav{gap:2px;padding-inline:8px}
 .gb nav .btn{min-width:0;gap:0;padding:0;font-size:0}
 .gb nav .btn svg{display:block}
}
@media(min-width:500px) and (max-width:800px){
 .gb nav .btn[aria-current=step]{min-width:max-content;padding-inline:12px;gap:6px;font-size:var(--fs-ui)}
}
@media(min-width:651px) and (max-height:780px){
 .gb:not(.gb-settings){width:min(1340px,100vw - 24px)}
 .gb form{height:calc(100dvh - 24px)}
 .gb header,.gb footer{padding:8px 18px;min-height:54px}
 .gb nav .btn{min-height:40px}
 .gb .gb-main{padding:16px 20px}
 .gb section,.gb-writing,.gb-scope-controls,.gb-questions,.gb-single .gb-main{gap:12px}
 .gb .gb-questions .gb-choices button{padding:10px 12px;min-height:42px}
 .gb .gb-concept .gb-scope{padding:12px}
 .gb .gb-cards label{padding:8px}
 .gb .gb-review,.gb section:has(.gb-review),.gb-review-choices,.gb-tiles{gap:10px}
 .gb-review-card{padding:10px;min-height:68px}
 .gb-review-grid:has(.gb-chosen){gap:16px}
 .gb-plan{padding:14px 16px}
 .gb-image-tools,.gb-extras{gap:8px}
 .gb-image-work textarea{min-height:66px}
 .gb-candidate .gb-thumb,.gb-drawing,.gb-style-sample{max-height:clamp(155px,100dvh - 350px,398px)}
 .gb-candidate:has(.gb-versions) .gb-thumb{max-height:clamp(138px,100dvh - 418px,320px)}
 .gb-candidate .gb-versions{margin-top:4px}
 .gb-chosen>div:first-child>.gb-thumb{max-height:clamp(154px,100dvh - 386px,350px)}
}
@media(max-height:655px){
 .gb header,.gb footer{padding-block:6px;min-height:50px}
 .gb .gb-main{padding-block:10px}
 .gb .gb-review,.gb section:has(.gb-review),.gb-review-choices,.gb-tiles,.gb-single .gb-main,.gb section:has(.gb-style-head){gap:8px}
 .gb-review-card{padding:8px;min-height:58px}
 .gb-review-card b{font-size:var(--fs-ui)}
 .gb-review>details{padding-top:6px}
 .gb-plan{padding:10px 12px;font-size:var(--fs-ui)}
 .gb .gb-plan .gb-prose>:is(h4,h5):not(:first-child){margin-top:.65em}
 .gb .gb-plan .gb-prose>*+*{margin-top:.28em}
 .gb-plan .gb-prose{line-height:1.4}
 .gb-reply,.gb .gb-image-tools,.gb-extras{gap:6px}
 .gb-cover div{padding:10px}
 .gb-single .gb-field textarea{min-height:5em;font-size:var(--fs-read)}
 .gb .gb-cue .gb-cue-play{min-height:44px;padding:6px}
 .gb .gb-cue-pick{min-height:36px}
 .gb .gb-cues{gap:6px}
 .gb .gb-style{padding:8px 12px}
 .gb .gb-image-tools .gb-attach{padding-top:5px}
 .gb-candidate .gb-take-actions{margin-top:6px}
 .gb-candidate .gb-versions button{width:66px}
 .gb-image-tools .gb-frame-list{grid-template-columns:repeat(auto-fit,minmax(min(118px,100%),1fr))}
 .gb-frame{grid-template-columns:30px minmax(0,1fr);padding:4px;font-size:var(--fs-small)}
 .gb .gb-frame img,.gb-frame>svg{height:30px}
 .gb-frame-list:has(>:nth-child(5)){gap:4px}
 .gb-frame-list:has(>:nth-child(5)) .gb-frame{padding:3px;line-height:1.15;column-gap:4px}
 .gb-image-tools:has(.gb-frame:nth-child(5)) .gb-drawer textarea{min-height:54px;height:54px}
 .gb-image-tools:has(.gb-frame:nth-child(5)) .gb-attach select{padding-block:6px}
}
@container(min-width:554px){
 .gb-chosen:has(>div:nth-child(5)){gap:4px 6px}
 .gb-chosen:has(>div:nth-child(5))>div:not(:first-child){grid-template-columns:44px minmax(0,1fr);column-gap:5px;align-content:center}
 .gb-chosen:has(>div:nth-child(5))>div:not(:first-child)>.gb-thumb{height:34px}
 .gb-chosen:has(>div:nth-child(5))>div:not(:first-child) .gb-frame-label small{font-size:var(--fs-small);line-height:1.2}
 .gb-chosen:has(>div:nth-child(5))>div:first-child>.gb-thumb{max-height:clamp(128px,100dvh - 425px,370px)}
}
@media(min-width:651px) and (max-width:960px) and (max-height:600px){
 .gb:not(.gb-settings){width:100vw;border:0;border-radius:0}
 .gb form{height:100dvh}
 .gb header,.gb footer{padding-block:4px;min-height:46px}
 .gb nav .btn{min-height:36px}
 .gb .gb-main{padding:6px 14px}
 .gb .gb-review-choices,.gb .gb-tiles{gap:6px}
 .gb .gb-review-card{padding:6px}
}
@media(max-width:650px){
 .gb header .gb-preferences{font-size:0;gap:0;padding:0;width:34px;height:34px}
 .gb .gb-setup{padding:16px 16px 0}
 .gb-markup{width:100vw;height:100dvh;border:0;border-radius:0}
 .gb .gb-candidate .btn{font-size:var(--fs-small);padding:6px}
 .gb{width:100vw;border:0;border-radius:0}
 .gb-ideas-head .btn{min-width:40px;min-height:40px}
 .gb-brand small{display:none}
 .gb header{gap:6px}
 .gb .gb-talk{padding-inline:9px}
 .gb form{height:100dvh}
 .gb header,.gb footer,.gb-main,.gb-single .gb-main{padding:14px 16px}
 .gb nav{padding:0 8px}
 .gb footer{flex-wrap:wrap;gap:6px;min-height:66px}
 .gb-note:not(:empty){order:3;width:100%}
 .gb-actions{gap:4px;flex-wrap:wrap;justify-content:end;max-width:100%}
 .gb-actions .btn,.gb footer>.btn{padding:0 8px;font-size:var(--fs-ui)}
 .gb-actions .btn svg,.gb-finish span>svg:first-child{display:none}
 .gb-finish,.gb-row,.gb-choices,.gb-worlds{grid-template-columns:minmax(0,1fr)}
 .gb-finish label{display:grid;grid-template-columns:100px 1fr}
 .gb-finish small{text-align:right}
 .gb-length,.gb-gallery{grid-template-columns:repeat(2,minmax(0,1fr))}
 .gb-cards label{padding:10px}
 .gb-choices .btn{min-height:40px}
 .gb-provider{gap:6px}
 .gb-welcome{align-items:flex-start}
}
@media(max-width:650px){
 .gb header,.gb footer{padding-block:8px;min-height:54px}
 .gb .gb-main{padding:12px 14px}
 .gb .gb-main section,.gb .gb-review,.gb-writing,.gb-scope-controls,.gb-concept,.gb-single .gb-main{gap:10px}
 .gb .gb-scope .gb-cards label{padding:7px}
 .gb .gb-scope .gb-length{grid-template-columns:repeat(4,minmax(0,1fr))}
 .gb .gb-scope .gb-length span>svg{display:none}
 .gb .gb-scope .gb-length small{font-size:var(--fs-small)}
 .gb .gb-scope .gb-length label:has(:checked){box-shadow:inset 0 0 0 1px var(--accent-text)}
 .gb .gb-actions[data-offer=true]{display:flex;margin-left:auto;width:auto;flex:1 1 206px;gap:4px}
 .gb .gb-actions[data-offer=true] small{flex-basis:100%;font-size:var(--fs-small);text-align:right}
 .gb .gb-gallery:not(.gb-expanded){grid-template-columns:repeat(3,minmax(0,1fr))}
 .gb-gallery span{padding:5px 6px;font-size:var(--fs-small)}
 .gb-gallery:not(.gb-expanded) img{aspect-ratio:1.32}
 .gb-style-head{gap:8px}
 .gb-style-head b{display:none}
 .gb-style-tools{gap:6px}
 .gb .gb-style{padding:8px}
 .gb .gb-cue .gb-cue-play,.gb .gb-cue .gb-cue-pick{min-height:44px}
 .gb .gb-cues{gap:6px}
 .gb .gb-review-card{min-height:62px;padding:7px}
 .gb-review-card b{font-size:var(--fs-ui)}
 .gb .gb-review-choices,.gb .gb-tiles{gap:6px}
 .gb-edit-links .btn{padding:0 6px}
 .gb .gb-candidate .gb-versions button{width:64px}
 .gb-candidate .gb-versions{margin-top:5px}
 .gb .gb-candidate .gb-palette{margin-top:4px}
 .gb .gb-candidate>.gb-thumb{max-height:clamp(150px,100dvh - 494px,260px)}
 .gb .gb-scope .gb-cards{gap:6px}
}
@container(max-width:553px){
 .gb-chosen>div:first-child>.gb-thumb{max-height:clamp(132px,100dvh - 550px,250px)}
 .gb-chosen>div{grid-template-columns:46px minmax(0,1fr);column-gap:5px}
 .gb-review>details{padding-top:8px}
}
@media(max-width:380px){
 .gb header .gb-talk{width:36px;gap:0;font-size:0}
 .gb header .gb-talk svg{display:block}
}
@media(min-width:364px) and (max-width:565px){
 .gb .gb-cues{grid-template-columns:repeat(4,minmax(0,1fr))}
}
`;
