// A plan is interview input. Saving one never changes project.json, starts work or authorizes paid generation.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gameBriefKit } from './game-brief.page.mjs';
import type { BriefState, GameFields } from './game-brief.page.mjs';
import { beforeBuild } from './game-start.mts';
import { isRecord } from './guards.mts';
import { interviewImage, interviewImageKinds, interviewLabel, interviewPoints } from './interview-art.mts';
import type { InterviewPoint } from './interview-art.mts';
import { findKeyShapes } from './key-shapes.mts';
import { linkOnTheWay } from './paths.mts';
import { readProject } from './project-root.mts';
import { INTERVIEW_PICTURE } from './recipe-home.mts';
import { withFileLock, writeJsonAtomic } from './services/fsutil.mts';
import { ensureScratch } from './services/ledger.mts';
export { gameBriefKit, newGame } from './game-brief.page.mjs';

const FILE = '.pixelriver/game-brief.json';
const { options, limits, maxQuestions, maxTargets, text, visualText, portable, portableLimit } = gameBriefKit();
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
type Clarification = BriefQuestion & { answer: string };
type Target = { kind: string; file: string; hash: string; label?: string; points?: InterviewPoint[] };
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
    const { answer, ...question } = row;
    if (!validQuestion(question) || !briefTextSafe(answer, 400) || (!draft && !answer.trim())) return null;
    clarifications.push({ ...question, answer: answer.trim() });
  }
  if (raw.clarifications !== undefined && original?.questions?.some((q, i) => {
    const row = clarifications[i];
    return !row || row.prompt !== q.prompt || row.answer !== original.answers[i]?.trim()
      || row.recommended !== q.recommended || JSON.stringify(row.choices) !== JSON.stringify(q.choices);
  })) return null;
  for (const row of images) {
    if (!isRecord(row) || Object.keys(row).some((k) => !['kind', 'file', 'hash', 'label', 'points'].includes(k))) return null;
    const { kind, file, hash, label } = row;
    if (typeof kind !== 'string' || !interviewImageKinds.includes(kind) || !briefWords(file, 160) || !INTERVIEW_PICTURE.test(file)
      || typeof hash !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(hash)) return null;
    if (label !== undefined && !interviewLabel(label)) return null;
    const points = row.points === undefined ? undefined : interviewPoints(row.points);
    if (points === null) return null;
    targets.push({ kind, file, hash, ...(label !== undefined ? { label } : {}), ...(points ? { points } : {}) });
  }
  return { clarifications, targets };
}

function fieldsOf(raw: unknown, original?: Original) {
  if (!isRecord(raw)) return null;
  // Older briefs lack the interview fields. Do not invent choices or change their digests.
  const optional = new Set(['scope', 'controls', 'title', 'styleId', 'styleName', 'styleDescription', 'loop', 'goal', 'sound', 'reference', 'imagery', 'assets', 'approval']);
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

export function gameBriefText(root: string) {
  const state = gameBrief(root);
  return state.editable && state.fields ? text(state.fields) : null;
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
  // Normalized coordinates, explicit null marks and formatting can grow a compact submission.
  if (Buffer.byteLength(JSON.stringify(fields, null, 2)) + 1 > MAX_BRIEF_BYTES) return bad;
  try {
    if (!beforeBuild(root, readProject(root))) return off;
    if (targets.some((t) => interviewImage(root, t.file)?.hash !== t.hash))
      return { ok: false, error: 'A selected image changed or is missing. Check your targets before sending.' };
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
.gb{width:min(1112px,calc(100vw - 48px));max-width:none;max-height:none;margin:auto;padding:0;overflow:hidden;color:var(--text);background:var(--surface-1);border:1px solid var(--line-strong);border-radius:var(--r-lg);box-shadow:var(--pop);font:500 var(--fs-read)/1.45 var(--font-ui)}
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
.gb form{display:flex;flex-direction:column;height:min(768px,calc(100dvh - 64px));margin:0}
.gb header,.gb footer,.gb-actions,.gb summary,.gb-cards span,.gb-welcome,.gb-examples,.gb-more,.gb-provider,.gb-brand,.gb-sent{display:flex;align-items:center;gap:10px}
.gb header,.gb footer,.gb-more,.gb summary{justify-content:space-between}
.gb header,.gb footer{flex:none;padding:14px 24px}
.gb header{background:linear-gradient(110deg,var(--accent-soft),transparent 65%)}
.gb-brand>svg,.gb aside svg,.gb-provider>svg,.gb summary svg,.gb-welcome svg,.gb-sent svg{color:var(--accent-text);flex:none}
.gb h2,.gb h3,.gb p,.gb figure{margin:0}
.gb h2{font-size:var(--fs-title)}
.gb h3{font-size:var(--fs-head);letter-spacing:-.025em;line-height:1.25}
.gb h3:focus{outline:none}
.gb small,.gb-note{display:block;color:var(--muted);font-size:var(--fs-ui);font-weight:450}
.gb .gb-intro small{margin-top:6px}
.gb-paths{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.gb-paths>div{display:flex;flex-direction:column;align-items:flex-start;gap:10px;padding:18px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-2)}
.gb-paths>div:first-child{background:linear-gradient(140deg,var(--accent-soft),var(--surface-1));border-color:var(--accent-line)}
.gb-paths .btn{margin-top:auto}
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
.gb-scroll{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) minmax(318px,34%)}
.gb-main,.gb aside{overflow:auto;overscroll-behavior:contain;min-width:0;scrollbar-width:thin}
.gb-main{padding:26px 32px}
.gb .gb-single{grid-template-columns:minmax(0,1fr)}
.gb-single .gb-main{width:min(100%,790px);margin:0 auto;display:flex;flex-direction:column;gap:20px}
.gb section,.gb-questions,.gb-review,.gb-connections,.gb-field,.gb-cards label{display:flex;flex-direction:column;gap:18px;min-width:0}
.gb section{width:100%}
.gb aside{border-left:1px solid var(--line);background:var(--surface-2)}
.gb figure{position:relative;aspect-ratio:16/9;overflow:hidden;background:var(--well)}
.gb img{width:100%;height:100%;object-fit:cover;display:block}
.gb-pixel{image-rendering:pixelated}
.gb figcaption{position:absolute;left:12px;bottom:12px;background:var(--surface-1);color:var(--text);font-size:var(--fs-small);padding:5px 9px;border-radius:var(--r-md)}
.gb-recap{padding:20px 24px}
.gb .gb-recap .gb-prose{font-size:var(--fs-title);line-height:1.35;letter-spacing:-.015em;font-weight:600;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;margin:10px 0 18px}
.gb-recap button{display:flex;gap:12px;align-items:center;padding:10px 0;text-align:left;border:none;background:none;border-top:1px solid var(--line);width:100%;font:inherit;font-size:var(--fs-ui);color:inherit;cursor:pointer}
.gb-recap button:hover{color:var(--accent-text)}
.gb-recap span{overflow-wrap:anywhere}
.gb-recap svg:last-child{margin-left:auto;color:var(--muted)}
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
.gb-choices,.gb-examples{gap:8px;flex-wrap:wrap}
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
.gb-gallery button{padding:0;position:relative;overflow:hidden;border:1px solid var(--line-field);border-radius:var(--r-lg);color:var(--text);background:var(--well);text-align:left;cursor:pointer;font:600 var(--fs-ui)/1.4 var(--font-ui)}
.gb-gallery button:hover{border-color:var(--accent)}
.gb-gallery img{aspect-ratio:2.1;height:auto}
.gb-gallery span{display:block;padding:6px 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gb-gallery svg{display:none;position:absolute;top:6px;right:6px;background:var(--surface-1);border-radius:var(--r-pill)}
.gb-gallery [aria-pressed=true] svg{display:block}
.gb-gallery button[aria-pressed=true]{outline:2px solid var(--accent);outline-offset:-2px}
.gb-connections{gap:8px}
.gb-provider{padding:10px 0;border-top:1px solid var(--line);font-size:var(--fs-ui)}
.gb-provider>:last-child{margin-left:auto;flex:none}
.gb summary{list-style:none;font-weight:600;cursor:pointer}
.gb summary::-webkit-details-marker{display:none}
.gb-review>div{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;border-bottom:1px solid var(--line);padding-bottom:18px;overflow-wrap:anywhere}
.gb-review .gb-more h4{display:flex;align-items:center;gap:8px;margin:0;color:var(--accent-text);font-size:var(--fs-title);letter-spacing:-.015em}
.gb-review dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:12px;margin:0}
.gb-review dl>div{padding-left:10px;border-left:2px solid var(--line-strong)}
.gb-review dt,.gb-detail small{color:var(--muted);font-size:var(--fs-ui);font-weight:500}
.gb-review dd{margin:2px 0 0;font-size:var(--fs-read);font-weight:600}
.gb-review pre{margin:12px 0 0;white-space:pre-wrap;overflow-wrap:anywhere;font:400 var(--fs-read)/1.7 var(--font-ui)}
.gb-review pre strong{color:var(--accent-text)}
.gb-cover,.gb-steps,.gb-steps span,.gb-pending{display:flex;align-items:center;gap:12px}
.gb-cover{background:linear-gradient(110deg,var(--accent-soft),var(--surface-2));border-radius:var(--r-lg);overflow:hidden;flex:none}
.gb-cover figure{width:35%;max-height:112px;flex:none}
.gb-cover div{min-width:0;overflow-wrap:anywhere;padding:14px}
.gb-cover b{font-size:var(--fs-title);overflow-wrap:anywhere}
.gb-steps span{flex:1;gap:8px;font-size:var(--fs-ui);padding:10px 0;border-bottom:2px solid var(--line-strong)}
.gb-steps .gb-next{color:var(--accent-text);border-color:var(--accent)}
.gb-pending{justify-content:space-between;flex-wrap:wrap}
.gb-pending:empty{display:none}
.gb-pending a{text-decoration:none}
.gb-single p{margin:6px 0}
.gb-plan{padding:clamp(16px,2vw,26px);border-radius:var(--r-lg);background:var(--well);font-size:var(--fs-long)}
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
.gb-chatting aside{display:none}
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
.gb .gb-clarity,.gb-trail,.gb-kinds,.gb-attach,.gb-gen,.gb-art-info,.gb-also,.gb-candidate>div,.gb-chosen{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.gb .gb-clarity{margin-left:8px;font-size:var(--fs-ui);color:var(--live);cursor:help;white-space:nowrap}
.gb-meter{background:linear-gradient(90deg,var(--live) var(--score),var(--line-strong) var(--score));height:5px;width:68px;border-radius:6px}
.gb nav .btn{padding-inline:10px}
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
.gb-targets,.gb-options{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}
.gb-gen{justify-content:space-between}
.gb-attach select{width:auto;max-width:100%;flex:1}
.gb-attach .gb-thumb{width:54px;height:38px}
.gb-art-info{color:var(--live);font-size:var(--fs-ui)}
.gb-art-info:empty,.gb-options:empty,.gb-gen:empty{display:none}
.gb-extras:empty{display:none}
.gb-kinds b{margin-right:auto}
.gb-kinds{color:var(--accent-text)}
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
.gb-candidate .gb-thumb{max-height:37dvh;aspect-ratio:16/9}
.gb-candidate>div{margin:10px 0 0}
.gb-candidate .gb-pick{margin-left:auto}
.gb-candidate:has(.gb-pick[aria-pressed=true]) .gb-thumb{outline:2px solid var(--live)}
.gb-candidate .gb-versions{flex-wrap:nowrap;overflow-x:auto;padding:3px;scrollbar-width:thin}
.gb-versions button{position:relative;padding:0;border:0;border-radius:var(--r-md);overflow:hidden;cursor:pointer;width:90px;height:52px;flex:none}
.gb-versions svg{position:absolute;right:4px;top:4px;background:var(--surface-1);color:var(--live);border-radius:50%}
.gb-versions [aria-pressed=true]{outline:2px solid var(--accent-text);outline-offset:1px}
.gb-annotations{background:var(--surface-2);border-radius:var(--r-md);padding:12px;font-size:var(--fs-ui)}
.gb-annotations p{width:100%;overflow-wrap:anywhere}
.gb-annotations b{margin-right:8px;color:var(--accent-text)}
.gb-also{padding:14px;background:var(--surface-2);border-radius:var(--r-lg)}
.gb-also b,.gb-also small{width:100%}
.gb-also .btn{white-space:normal;overflow-wrap:anywhere;text-align:left}
.gb-also [aria-pressed=true]{color:var(--live);border-color:var(--live)}
.gb .gb-also select{width:auto;padding:6px 8px;font-size:var(--fs-ui)}
.gb-chosen>div{max-width:130px;overflow-wrap:anywhere}
.gb-zoom{width:max-content;min-width:96px;min-height:96px;max-width:94vw;padding:0;border:0;background:var(--well);border-radius:var(--r-lg);text-align:center}
.gb-zoom::backdrop{background:var(--overlay)}
.gb .gb-zoom img{max-width:94vw;max-height:88dvh;width:auto;height:auto;object-fit:contain}
.gb .gb-zoom button,.gb-cover figure button{position:absolute;right:10px;top:10px;background:var(--surface-1)}
.gb-cover figure button{inset:0;opacity:0;cursor:zoom-in}
.gb-cover figure button:focus-visible{opacity:1}
.gb-chosen .gb-thumb{width:118px;height:80px}
.gb-chosen small{margin-top:4px}
@media(max-width:1120px){.gb nav .btn svg{display:none}}
@media(max-width:570px){.gb .gb-clarity{font-size:var(--fs-small);margin-left:0}.gb-meter,.gb-brand>svg,.gb .gb-talk svg{display:none}.gb-brand{gap:4px;flex-wrap:wrap}.gb .gb-brand h2{font-size:var(--fs-read)}.gb-choices .btn{flex-wrap:wrap}.gb .gb-talk{white-space:nowrap}}
@media(prefers-reduced-motion:no-preference){
 .gb section,.gb figure{animation:gb-reveal .2s ease-out}
 @keyframes gb-reveal{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
}
@media(max-width:960px){
 .gb nav .btn{padding:0 10px}
 .gb-scroll{grid-template-columns:minmax(0,1fr)}
 .gb aside{display:none}
 .gb-chatting .gb-main,.gb-chatting nav,.gb-chatting footer{display:none}
 .gb-chatting .gb-scroll{grid-template-columns:minmax(0,1fr)}
 .gb-chat{border-left:0;border-top:1px solid var(--line);padding-inline:max(16px,calc((100% - 580px)/2))}
}
@media(max-width:650px){
 .gb header .gb-preferences{font-size:0;gap:0;padding:0;width:34px;height:34px}
 .gb .gb-setup{padding:16px 16px 0}
 .gb-markup{width:100vw;height:100dvh;border:0;border-radius:0}
 .gb .gb-actions[data-offer=true]{display:grid;grid-template-columns:auto auto;gap:3px;margin-left:0;width:100%}
 .gb-actions[data-offer=true] small{grid-column:1/-1;text-align:right}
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
 .gb-finish,.gb-row,.gb-choices,.gb-paths{grid-template-columns:minmax(0,1fr)}
 .gb-finish label{display:grid;grid-template-columns:100px 1fr}
 .gb-finish small{text-align:right}
 .gb-length,.gb-gallery{grid-template-columns:repeat(2,minmax(0,1fr))}
 .gb-cards label{padding:10px}
 .gb-choices .btn{min-height:40px}
 .gb-provider{gap:6px}
 .gb-welcome{align-items:flex-start}
}
`;
