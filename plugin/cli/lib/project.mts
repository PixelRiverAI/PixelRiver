// pixelriver/project.json: locate, read, update.
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  HOLD_REASON, IDLE_AFTER_DONE, IDLE_GAP_MIN, IDLE_REASON, MAX_PAUSES, RECORD_KEYS, budgetClock, budgetOf, clockCut, clockCutNote, clockRefusal, coerceNumber,
  holdMinutes, idlePause, initialStart, lastSessionStart, lastWorkAt, retiredSetting, startBeforeInit, startBeforeInitRefusal, timeLeftNote, userApproval, validateBudget, withHold,
} from './budget.mts';
import { isIsoDateTime, isoDateTime } from './dates.mts';
import { errorMessage, field as fieldOf, isRecord } from './guards.mts';
import type { Press } from './game-start.mts';
import { styleProblem } from './game-style.mts';
import { consentValues, grants, touchesConsent } from './machine-record.mts';
import { LOCK_DIR, withLock } from './wiki-learn.mts';
import { writeJsonAtomic } from './services/fsutil.mts';
import { PROJECT_FILE, isDesktopEngine, notAProject, readProject } from './project-root.mts';
import { holdSince } from './owner-hold.mts';

export { PROJECT_FILE, findProjectRoot, nearestProjectRoot, readProject } from './project-root.mts';
export const MODES = ['new', 'existing'];

const projectLock = (dir: string) => path.join(dir, LOCK_DIR, 'project.lock');

/**
 * Write project.json whole (services/fsutil.mts writeJsonAtomic: a temp file renamed over it, retried past a scanner's
 * brief hold on Windows), so a reader never sees half a file. It takes no lock: pixelriver init's first write uses it;
 * a change to a project that is there goes through updateProject or setProject.
 */
export function writeProject(dir: string, data: unknown) {
  writeJsonAtomic(path.join(dir, PROJECT_FILE), data);
}

/**
 * Read, change and write project.json under the project lock (the one setProject takes), so another writer cannot lose
 * this change or have its own lost. `mutate` changes the project in place or returns a whole new one; returning false
 * writes nothing. Not re-entrant: never call it from inside setProject or another updateProject.
 * @param dir project root
 * @returns the project as written (as read, when nothing was written)
 */
export function updateProject(dir: string, mutate: (project: Record<string, any>) => Record<string, any> | false | void): Record<string, any> {
  if (!existsSync(path.join(dir, PROJECT_FILE))) throw new Error(notAProject(dir));
  return withLock(projectLock(dir), () => {
    const project = readProject(dir);
    const out = mutate(project);
    if (out === false) return project;
    const next = out && typeof out === 'object' ? out : project;
    writeProject(dir, next);
    return next;
  }, { what: PROJECT_FILE });
}

/** How much the user wants to be asked: `hands-off` is what `handsOff: true` means (ask nothing; the agent decides). */
export const CONTROL_LEVELS = Object.freeze(['hands-off', 'normal', 'close']);

/**
 * The project's control level: `control` when it is one of CONTROL_LEVELS, else hands-off for a hands-off build, else
 * normal.
 */
export function controlOf(project: Record<string, any> | null | undefined): 'hands-off' | 'normal' | 'close' {
  if (project && CONTROL_LEVELS.includes(project.control)) return project.control;
  return project?.handsOff === true ? 'hands-off' : 'normal';
}

/** The words of the owner's order to build (`start.order`, game-start.mts), or null: none was given, or it was taken back. */
export function orderOf(project: Record<string, unknown> | null | undefined): string | null {
  const order = fieldOf(project?.start, 'order');
  const words = fieldOf(order, 'userApproved');
  return fieldOf(order, 'takenBack') === undefined && typeof words === 'string' && words.trim() ? words : null;
}

/**
 * `control` and `handsOff` stay in step: setting one sets the other (handsOff=false only moves control off
 * hands-off). Both at once must agree.
 */
function controlInStep(parsed: Assignment[], project: Record<string, any>) {
  const top = (k: string) => parsed.find(({ key }) => key.length === 1 && key[0] === k);
  const control = top('control');
  const handsOff = top('handsOff');
  if (control && handsOff) {
    if (control.value !== null && typeof handsOff.value === 'boolean' && (control.value === 'hands-off') !== handsOff.value) {
      throw new Error(`control and handsOff disagree (control=${control.value}, handsOff=${handsOff.value}): set one of them, the other follows`);
    }
    return parsed;
  }
  if (control && CONTROL_LEVELS.includes(control.value)) return [...parsed, { key: ['handsOff'], value: control.value === 'hands-off' }];
  if (handsOff?.value === true) return [...parsed, { key: ['control'], value: 'hands-off' }];
  if (handsOff?.value === false && controlOf(project) === 'hands-off') return [...parsed, { key: ['control'], value: 'normal' }];
  return parsed;
}

/**
 * The refusal of `handsOff=true` / `control=hands-off` without the owner's words. A hands-off build waives every later
 * question (the read-back's reply, the look picks, the findings), so only the owner can ask for one, and a choice they
 * handed over is not that.
 */
export const HANDS_OFF_REFUSAL =
  `handsOff refused: a hands-off build is the owner's to ask for, in their own words that the build runs without them: pixelriver project set handsOff=true --user-approved "<their words>" (words such as "no questions, just build it" or "don't check with me, build it"). A choice they handed you ("you decide", "your call", "pick whichever you like") settles that choice alone: decide it, say it in one line and record it as your assumption. Never your own words, a default, an acknowledgement or a host's approval prompt`;

/** The refusal of a yes to paid calls (`what`: the settings that say it) without the owner's words. */
const paidRefusal = (what: string, given: string) =>
  `${what} refused: paying is the owner's to allow, in their own words: pixelriver project set ${given} --user-approved "<their words>" (words such as "use what you need", "paid services are fine" or "up to $10 on Meshy"). Words they already said count, an order that names the service and a sum too: quote them and ask nothing. An order to build, a key they connected, "you decide", an acknowledgement or a host's approval prompt is no such words. Never your own words or a default`;

/** The refusal of a `start` set by hand: it holds the owner's words, quoted through --user-approved. */
const START_BY_HAND = `start refused: start is PixelRiver's record of the owner's words (pixelriver project set handsOff=true --user-approved "<their words>" writes start.handsOff, pixelriver project set look=waived --user-approved "<their words>" writes start.look, pixelriver project set build=ordered --user-approved "<their order>" writes start.order, pixelriver project set stage=building --user-approved "<their reply to the read-back>" writes start.build), never set by hand`;

/** The refusal of `look=waived` without the owner's words. */
export const LOOK_WAIVER_REFUSAL =
  `look refused: building with no target images is the owner's to say, in their own words: pixelriver project set look=waived --user-approved "<their words>" (words such as "no images, just build it" or "skip the look"). Never because image generation is not set up, a round is slow or they have not answered: then make the images, show them and wait. Never your own words, a default or an acknowledgement`;

/** The refusal of `build=ordered` without the owner's words. */
export const ORDER_REFUSAL =
  `build refused: starting before the look and the design are approved is the owner's to order, in their own words: pixelriver project set build=ordered --user-approved "<their order, word for word>" (words such as "go make me a game about moths", "build me a tower defence" or "just build it"). "Let's make a game", a vague idea, a choice they handed you ("you decide") or an acknowledgement is no order, nor is a request for the interview or to see the look or the design first. Never your own words or a default`;

/** The refusal of `build=ordered` where no start is left to order. */
const ORDER_TOO_LATE = 'build refused: there is no start left to order: this game was onboarded, or its build has already started (pixelriver status)';

/**
 * `look=waived` and `build=ordered` are no keys of project.json: each is the owner's word on the start of a new game,
 * kept as `start.look` and `start.order`, which game-start.mts reads, and taken back with null.
 */
const OWNER_SAYS = Object.freeze({
  look: { value: 'waived', refusal: LOOK_WAIVER_REFUSAL, said: 'the owner said to build without target images', back: 'the waiver taken back' },
  build: { value: 'ordered', refusal: ORDER_REFUSAL, said: 'the owner ordered this game built', back: 'the order taken back' },
});

/**
 * The refusal of one command that would take one sentence of the owner's for two things: the build's start, an order to
 * build, a hands-off build, the look's waiver and a yes to paid calls are each said in a command of their own, with the
 * owner's words for each.
 */
const apartRefusal = (what: string) =>
  `${what} refused: the build's start (stage), an order to build (build=ordered), a hands-off build (handsOff, control), the look's waiver (look=waived) and a yes to paid calls (services.paid=approved, a budget) are each set in a command of their own, with the owner's own words for each: one sentence of theirs never stands for two of them`;

/** Write `start.<key>` (the record of the owner's words for a hands-off build, the look's waiver, an order to build or the build's start). Mutates both. */
function recordStart(project: Record<string, any>, key: 'handsOff' | 'build' | 'look' | 'order', entry: Record<string, unknown>, changed: string[]) {
  if (!isRecord(project.start)) project.start = {};
  project.start[key] = entry;
  if (!changed.includes(`start.${key}`)) changed.push(`start.${key}`);
}

// the first segment is a word; later ones may start with a digit (services.3ds-max.why, aspects.3d-models.mode)
const KEY_RE = /^[A-Za-z_][\w-]*(\.[A-Za-z0-9_][\w-]*)*$/;
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);
/** Top-level keys that are always strings (a JSON string literal is unwrapped; `null` removes the key). */
const STRING_KEYS = new Set(['title', 'engine', 'platform', 'mode', 'stage']);
/** The answers to the art-approval question: all of it, the early art, none of it, or the person's own words. */
export const APPROVAL_MODES: readonly string[] = Object.freeze(['all', 'early', 'none', 'words']);
/** What `art.approval.aspects` may set per art aspect: the three answers that need no words. */
export const ASPECT_APPROVAL_MODES: readonly string[] = Object.freeze(['all', 'early', 'none']);
/** An art aspect's name as `art.approval.aspects` keys it, and the longest own words kept. */
const ASPECT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/;
const MAX_APPROVAL_WORDS = 2000;
/** The values of services.onOutOfCredits, shared by ENUM_KEYS and PROVIDER_POLICY. */
const OUT_OF_CREDITS = ['stop', 'fallback'];
/**
 * Settings with a fixed set of values (`null` removes the key): `services.onOutOfCredits` (stop the build, or the default
 * fallback, when a paid service is out of credits or refuses the key; `services.<id>.onOutOfCredits` sets it for one
 * provider: PROVIDER_POLICY), `services.imageProvider` (what `pixelriver image`
 * uses, never switching by itself) and `services.paid` (the user's go-ahead for paid calls).
 */
const ENUM_KEYS = new Map([
  // how much the user wants to be asked (Game Targets' findings, look-review rounds): kept in step with handsOff
  ['control', CONTROL_LEVELS],
  ['services.onOutOfCredits', OUT_OF_CREDITS],
  ['services.imageProvider', ['openai', 'codex']],
  // the user's go-ahead for paid calls in this project (the first request or the interview): approved (within each
  // allowance, under the stop rules), ask (before the first paid call: the default) or free-only; `pixelriver services setup`
  // reads it
  ['services.paid', ['approved', 'ask', 'free-only']],
  // the done-gate reads it (pixelriver wiki lint): a synonym or a typo must not silently switch it off
  ['stage', ['interviewing', 'building', 'finishing', 'done']],
  // who reviews a bake-off: a typo must not quietly mean "both" (a review page in a hands-off run)
  ['sourcing.reviewer', ['auto', 'agent', 'human', 'both']],
  // the screen orientation the game is designed for (pixelriver scaffold --orientation): playtest sizes and the done audit read it
  ['orientation', ['any', 'landscape', 'portrait']],
  // how the build fans out (orchestration.md): the user's consent is recorded beside it
  ['orchestration.mode', ['workflow', 'subagents', 'single', 'auto']],
  // the workflow size the user's consent allows (pixelriver review packet's agent cap: large 20)
  ['orchestration.size', ['medium', 'large']],
  // how much of the art the person approves (approvalRuleProblem): a typo must not quietly hand approvals to the agent
  ['art.approval.mode', APPROVAL_MODES],
  // where an object's menu shows in the Play window's Edit mode when the owner has not chosen (play.mts OBJECT_MENU_PLACES)
  ['play.objectMenu', ['auto', 'game', 'panel', 'both']],
]);

/**
 * What a command that changes the art approval rule clears with it: `art.approval.confirmed` when the words, the aspects
 * or the mode words change and the command does not set `confirmed` itself (the person confirms the rule said back
 * first), and `art.approval.aspects` when the words change and the command does not set the aspects again (they mapped
 * the old words). Returns the assignments to add and a note for each.
 */
function approvalClears(project: Record<string, any>, parsed: Assignment[]): { assignments: Assignment[]; notes: string[] } {
  let after: Record<string, unknown> = Object.fromEntries(Object.entries(project));
  for (const { key, value } of parsed) after = withValue(after, key, value);
  const before: Record<string, unknown> = isRecord(project.art) && isRecord(project.art.approval) ? project.art.approval : {};
  const now = isRecord(after.art) && isRecord(after.art.approval) ? after.art.approval : null;
  if (!now) return { assignments: [], notes: [] };
  // whether the command gives a field itself: the field, or an object above it that holds it
  const sets = (leaf: string) => parsed.some(({ key, value }) => {
    const k = key.join('.');
    if (k === `art.approval.${leaf}` || k.startsWith(`art.approval.${leaf}.`)) return true;
    if (k === 'art.approval') return isRecord(value) && Object.hasOwn(value, leaf);
    if (k === 'art') return isRecord(value) && isRecord(value.approval) && Object.hasOwn(value.approval, leaf);
    return false;
  });
  const differs = (leaf: string) => JSON.stringify(before[leaf] ?? null) !== JSON.stringify(now[leaf] ?? null);
  const wordsChanged = differs('words') || (now.mode === 'words' && before.mode !== 'words');
  const out: { assignments: Assignment[]; notes: string[] } = { assignments: [], notes: [] };
  if (wordsChanged && now.aspects !== undefined && !sets('aspects')) {
    out.assignments.push({ key: ['art', 'approval', 'aspects'], value: null });
    out.notes.push('art.approval.aspects was cleared: it mapped the earlier words (set it again with the new words where they map per aspect)');
  }
  if ((wordsChanged || differs('aspects')) && now.confirmed !== undefined && !sets('confirmed')) {
    out.assignments.push({ key: ['art', 'approval', 'confirmed'], value: null });
    out.notes.push('art.approval.confirmed was cleared: say the rule back to the person, and set art.approval.confirmed=true once they confirm it');
  }
  return out;
}

/**
 * Why a value is no `art.approval` rule, or null: an object of `mode` (APPROVAL_MODES, required), `words` (the person's
 * own words, one line; required for `words`), `confirmed` (true or false: the person confirmed the rule the agent said
 * back) and `aspects` (art aspect to all, early or none), nothing else; a null field (an older PixelRiver's) reads as
 * absent.
 */
export function approvalRuleProblem(v: unknown): string | null {
  const got = (x: unknown) => JSON.stringify(x)?.slice(0, 80);
  if (!isRecord(v)) return `art.approval must be an object, e.g. art.approval.mode=early (got ${got(v)})`;
  const extra = Object.keys(v).filter((k) => !['mode', 'words', 'confirmed', 'aspects'].includes(k));
  if (extra.length) return `art.approval holds mode, words, confirmed and aspects, not ${extra.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')}`;
  if (!APPROVAL_MODES.includes(String(v.mode)) || typeof v.mode !== 'string') return `art.approval.mode must be one of ${APPROVAL_MODES.join(', ')} (got ${got(v.mode)})`;
  const given = (x: unknown) => x !== undefined && x !== null;
  if (given(v.words) && !(typeof v.words === 'string' && v.words.trim() && v.words.length <= MAX_APPROVAL_WORDS && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v.words))) return `art.approval.words must be the person's own words on one line, at most ${MAX_APPROVAL_WORDS} characters (got ${got(v.words)})`;
  if (v.mode === 'words' && !given(v.words)) return `art.approval.mode=words needs the person's words: art.approval.words="<their words>" in the same command`;
  if (given(v.confirmed) && typeof v.confirmed !== 'boolean') return `art.approval.confirmed must be true or false: true once the person confirmed the rule you said back (got ${got(v.confirmed)})`;
  if (given(v.aspects)) {
    if (!isRecord(v.aspects)) return `art.approval.aspects must be an object of art aspect to ${ASPECT_APPROVAL_MODES.join(', ')}, e.g. art.approval.aspects.characters=all (got ${got(v.aspects)})`;
    for (const [k, m] of Object.entries(v.aspects)) {
      if (!ASPECT_NAME_RE.test(k)) return `art.approval.aspects: "${k.slice(0, 40)}" is not an art aspect's name (letters, digits, space, dot, dash, underscore)`;
      if (typeof m !== 'string' || !ASPECT_APPROVAL_MODES.includes(m)) return `art.approval.aspects.${k} must be one of ${ASPECT_APPROVAL_MODES.join(', ')} (got ${got(m)})`;
    }
  }
  return null;
}

/**
 * `services.<provider id>.onOutOfCredits`: one provider's own out-of-credits policy, which wins over
 * `services.onOutOfCredits` for that provider (an audio provider running dry need not stop the whole build).
 * The same values as the global key (`null` removes it).
 */
const PROVIDER_POLICY = { leaf: 'onOutOfCredits', values: OUT_OF_CREDITS };
const isProviderPolicyKey = (key: string[]) => key.length === 3 && key[0] === 'services' && key[2] === PROVIDER_POLICY.leaf;

/**
 * Parse `key=value`; value is JSON when valid, else the raw string. Dotted keys address nested objects.
 * title/engine/platform/mode/stage stay strings (or null, which setProject reads as "remove the key"). `traits` is a
 * list: `traits=2d,pixel-art` (or one word) is read as one, so no JSON quoting is needed in PowerShell or Bash, and a
 * JSON string that holds a JSON list (`traits="[\"2d\",\"pixel-art\"]"`, a shell's double quoting) is read as that list.
 * `malformed` (only then) holds the JSON error of a value that starts with "[" or "{" and does not parse: it is kept
 * as text, which setProject warns about.
 */
export function parseAssignment(arg: string): { key: string[]; value: any; malformed?: unknown } {
  const eq = String(arg).indexOf('=');
  if (eq < 0) throw new Error(`Expected key=value, got "${arg}"`);
  const key = arg.slice(0, eq).trim();
  if (!KEY_RE.test(key)) throw new Error(`Invalid key "${key}" in "${arg}" (use letters, digits, _ or -, dots for nesting)`);
  const segments = key.split('.');
  const bad = segments.find((s) => FORBIDDEN_SEGMENTS.has(s));
  if (bad) throw new Error(`Invalid key "${key}": segment "${bad}" is not allowed`);
  const raw = arg.slice(eq + 1);
  let value;
  let malformed: unknown = null;
  try {
    value = JSON.parse(raw);
  } catch (err) {
    value = raw;
    if (/^\s*[[{]/.test(raw)) malformed = errorMessage(err);
  }
  if (segments.length === 1 && STRING_KEYS.has(key) && value !== null && typeof value !== 'string') value = raw;
  if (segments.length === 1 && STRING_KEYS.has(key)) malformed = null; // "[WIP] Lantern" is a fine title
  if (segments.length === 1 && key === 'traits' && typeof value === 'string' && !malformed) value = traitList(value);
  return malformed ? { key: segments, value, malformed } : { key: segments, value };
}

/** "2d, pixel-art" → ["2d", "pixel-art"]; "" → []; text that is itself a JSON list → that list (checked as words later). */
function traitList(text: string) {
  if (/^\s*\[/.test(text)) {
    try {
      const list = JSON.parse(text);
      if (Array.isArray(list)) return list;
    } catch {
      // not a JSON list: split it, and the words check refuses the brackets and quotes
    }
  }
  return text.split(',').map((t) => t.trim()).filter(Boolean);
}

/** A trait word: what services/setup.mts projectTraits reads (letters, digits, '.', '_', '-'; no spaces, quotes or brackets). */
const TRAIT_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

type Assignment = Omit<ReturnType<typeof parseAssignment>, 'malformed'>;
type Assignments = string[] | ((project: ReturnType<typeof readProject>) => string[]);
type CriticLast = NonNullable<NonNullable<Parameters<typeof timeLeftNote>[2]>['criticLast']>;
/** What setProject takes besides the assignments (see its comment). */
type SetOptions = {
  now?: Date; reason?: string | null; userApproved?: string | null;
  criticLastOf?: ((dir: string, project: ReturnType<typeof readProject>) => CriticLast | null) | null;
  sessionStartOf?: ((dir: string) => string | null) | null; pausesMayDrop?: boolean;
  doneCheckOf?: ((dir: string) => { message: string; what: string } | null) | null;
  styleName?: ((id: string) => string | null) | null;
  startCheckOf?: ((dir: string, before: ReturnType<typeof readProject>) => { by: 'owner' | 'ordered' | 'hands-off' | 'unattended'; refusal: string | null; goAhead: string; first: string; record: Record<string, unknown>; press?: Press; note?: string } | null) | null;
};

/** Why `value` is no `traits` value (a list of words), or null; a removed key (null) is fine. */
function traitsProblem(value: unknown) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value) && value.every((t) => typeof t === 'string' && TRAIT_RE.test(t))) return null;
  return `traits must be a list of words (letters, digits, '.', '_' or '-'; no spaces, quotes or brackets), e.g. traits=2d,pixel-art or traits='["2d","pixel-art"]' (got ${JSON.stringify(value).slice(0, 80)}); the pixel-art rules read it`;
}

/** `a` is a version at least `b` (an unparsable `b` allows any version). */
function versionAtLeast(a: unknown, b: unknown) {
  const p = (v: unknown) => (typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v) ? v.split(/[.-]/).slice(0, 3).map(Number) : null);
  const x = p(a);
  const y = p(b);
  if (!x) return false;
  if (!y) return true;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return true;
}

/**
 * A copy of `obj` with `value` at the dotted `key` (objects on the way are copied, not changed). A null value removes
 * the key instead, and every parent object that leaves empty (see `removeKey`).
 */
function withValue(obj: Record<string, unknown>, key: string[], value: unknown): Record<string, unknown> {
  if (value === null) {
    const copy = structuredClone(obj);
    removeKey(copy, key);
    return copy;
  }
  const copy = { ...obj };
  if (key.length === 1) {
    copy[key[0]] = value;
    return copy;
  }
  const existing = copy[key[0]];
  const child = isRecord(existing) ? existing : {};
  copy[key[0]] = withValue(child, key.slice(1), value);
  return copy;
}

/**
 * Remove the dotted `key` from `obj` (mutated), and then each parent object on its path that it left empty; an object
 * that was empty before is kept. Readers take a missing key as they took the null that `<key>=null` wrote before.
 * @returns whether the key was there
 */
function removeKey(obj: Record<string, unknown>, key: string[]): boolean {
  const chain = [obj];
  for (const k of key.slice(0, -1)) {
    const next = chain.at(-1)![k];
    if (!isRecord(next) || !Object.hasOwn(chain.at(-1)!, k)) return false;
    chain.push(next);
  }
  const last = key[key.length - 1];
  if (!Object.hasOwn(chain.at(-1)!, last)) return false;
  delete chain.at(-1)![last];
  for (let i = chain.length - 1; i > 0 && Object.keys(chain[i]).length === 0; i--) delete chain[i - 1][key[i - 1]];
  return true;
}

/**
 * `value` without its null leaves: in a plain object (at any depth) a null entry is dropped, and so is an object that
 * dropping them leaves empty; an object given empty, and an array's items, stay as given. `undefined` when nothing is
 * left (a null, or an object of nothing but nulls), which setProject reads as `<key>=null`: remove the key.
 */
function withoutNulls(value: unknown): unknown {
  if (value === null) return undefined;
  if (!isRecord(value) || !Object.keys(value).length) return value;
  // rebuilt with fromEntries, so a JSON key such as "__proto__" stays a plain key
  const entries = Object.entries(value).map(([k, v]): [string, unknown] => [k, withoutNulls(v)]).filter(([, v]) => v !== undefined);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/** `budget.<key>` settings that hold a number (a numeric string from a shell is read as one). */
const BUDGET_NUMBERS = new Set(['budget.hours', 'budget.playtimeMinutes', 'budget.pausedMinutes']);
/** Settings that hold a time ("now" is the current time). */
const TIME_KEYS = new Set(['budget.startedAt', 'budget.doneAt', 'orchestration.at', 'orchestration.costNoticeAt']);

/**
 * The checks on the project.json fields other tracks read (handsOff, hooks.keepGoing, orchestration, paths, style,
 * art), on the project as it will be written: an Error message, or null. orientation and orchestration.mode are ENUM_KEYS.
 * @param roots the top-level keys the command sets
 * @param styleName the style atlas (an id's style name, or null when no style has it): `style` is checked against it
 *   when given, else by its shape alone (game-style.mts styleProblem)
 */
function fieldProblem(after: Record<string, any>, roots: Set<string>, styleName: ((id: string) => string | null) | null = null) {
  const bool = (v: unknown) => v === undefined || typeof v === 'boolean';
  if (roots.has('handsOff') && !bool(after.handsOff)) return `handsOff must be true or false: a hands-off build (the keep-going Stop hook reads it) (got ${JSON.stringify(after.handsOff)})`;
  if (roots.has('hooks') && after.hooks !== undefined) {
    if (!isRecord(after.hooks)) return 'hooks must be an object, e.g. hooks.keepGoing=true';
    if (!bool(after.hooks.keepGoing)) return `hooks.keepGoing must be true or false: keep going at a stop while plan tasks are open (got ${JSON.stringify(after.hooks.keepGoing)})`;
  }
  if (roots.has('orchestration') && after.orchestration !== undefined) {
    const o = after.orchestration;
    if (!isRecord(o)) return 'orchestration must be an object: { mode, size, consent, by, at, costNoticeAt }';
    if (o.size !== undefined && !(['medium', 'large'] as readonly unknown[]).includes(o.size)) return `orchestration.size must be medium or large: the workflow size the user's consent allows (got ${JSON.stringify(o.size)?.slice(0, 80)})`;
    if (o.consent !== undefined && !(typeof o.consent === 'string' && o.consent.trim() && o.consent.length <= 400)) return `orchestration.consent must be the user's own words, e.g. orchestration.consent="use workflows" (got ${JSON.stringify(o.consent)?.slice(0, 80)})`;
    if (o.by !== undefined && !(typeof o.by === 'string' && o.by.trim() && o.by.length <= 100)) return `orchestration.by must say who chose the mode, e.g. user or agent (got ${JSON.stringify(o.by)?.slice(0, 80)})`;
    for (const k of ['at', 'costNoticeAt']) {
      if (o[k] !== undefined && !isIsoDateTime(o[k])) return `orchestration.${k} must be an ISO 8601 time with seconds and an offset, or "now" (got ${JSON.stringify(o[k])?.slice(0, 80)})`;
    }
  }
  if (roots.has('paths') && after.paths !== undefined) {
    if (!isRecord(after.paths)) return 'paths must be an object, e.g. paths.wiki=pixelriver/wiki';
    const why = after.paths.wiki === undefined ? null : wikiFolderProblem(after.paths.wiki);
    if (why) return `paths.wiki must be a folder inside the project, e.g. pixelriver/wiki: ${why} (got ${JSON.stringify(after.paths.wiki)?.slice(0, 80)})`;
  }
  // the game's art style: a record pixelriver styles use writes, never a bare id or a half-set one
  if (roots.has('style') && after.style !== undefined) return styleProblem(after.style, styleName ?? undefined);
  // who approves the art (recipes/approval.mts reads it)
  if (roots.has('art') && after.art !== undefined) {
    if (!isRecord(after.art)) return 'art must be an object (it holds art.approval)';
    if (after.art.approval !== undefined) return approvalRuleProblem(after.art.approval);
  }
  return null;
}

/** What an allowance's `mode` may be: before every paid call, up to its sum, or no paid call. */
const ALLOWANCE_MODES = Object.freeze(['ask', 'budget', 'free-only']);

/**
 * Why a service's allowance that the command sets is none (`services.<id>.allowance`, as it will be written), or null: a
 * mode PixelRiver does not know, a sum with no mode and a budget with no sum above zero would each read as a yes or a no
 * the owner never gave. Taking something out of one is never refused.
 */
function allowanceProblem(after: Record<string, any>, parsed: Assignment[]) {
  const sets = parsed.filter(({ value }) => value !== null).map(({ key }) => key.join('.'));
  for (const [key, v] of consentValues(after)) {
    if (!key.endsWith('.allowance') || !touchesConsent(sets, key) || grants(key, v)) continue;
    const mode = fieldOf(v, 'mode');
    if ((mode === 'ask' || mode === 'free-only') && isRecord(v)) continue;
    const form = `${key}.mode must be one of ${ALLOWANCE_MODES.join(', ')}, and budget needs a sum above zero in the same command (${key}.mode=budget ${key}.usd=5, or .credits=200 for a service that bills in credits)`;
    return `${form}: no paid calls to it is ${key}.mode=free-only (got ${JSON.stringify(v)?.slice(0, 80)})`;
  }
  return null;
}

/**
 * Why a `paths.wiki` value cannot be the wiki folder (a relative folder inside the project), or null when it can: the
 * one rule for `pixelriver project set paths.wiki=…` and for every reader of the wiki folder.
 * @returns a clause that follows the value, for example "it is an absolute path"
 */
export function wikiFolderProblem(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return 'it is not a folder name';
  if (path.isAbsolute(value) || path.win32.isAbsolute(value) || /^[a-z]:/i.test(value)) return 'it is an absolute path';
  const rel = path.posix.normalize(value.replace(/\\/g, '/')).replace(/\/+$/, '');
  if (rel === '..' || rel.startsWith('../')) return 'it leaves the project folder';
  if (rel === '.' || rel === '') return 'it names the project folder itself';
  return null;
}

/**
 * Apply `key=value` assignments to pixelriver/project.json. The time budget (`budget.*`, references/budget-mode.md in
 * pixelriver-build) is checked as a whole after the assignments; its clock starts with the first `budget.hours` (at pixelriver
 * init's time when that was within the hour, or at a later session's start when init ran in an earlier one, else now),
 * `stage=done` stops it (`budget.doneAt`), and leaving done leaves the time at done out of it (a budget.pauses entry
 * "idle after done"). `stage=finishing|done` with much of the owner's time left prints a note (budget.mts timeLeftNote).
 * A budget is the owner's: the agent never sets one itself (`budget.by=agent`: budget.mts retiredSetting), and cutting a
 * running clock short takes their words (recorded in budget.approvals): fewer `budget.hours`, a cleared budget, an
 * earlier `budget.startedAt`, fewer `budget.pausedMinutes` (budget.mts clockCut), and setting a `budget.startedAt`
 * before pixelriver init (`created`), or a first one before this session's start when init ran in an earlier session,
 * the first start too (budget.mts startBeforeInit); a start set by hand prints the minutes it already counts as used.
 * `budget.approvals` is PixelRiver's record: never set by hand. `traits` must be a list of words.
 * @param dir project root
 * @param {string[]|((project: Record<string, any>) => string[])} assignments the assignments, or a function that
 *   returns them from the project as just read under the project lock (a copy): a value worked out from the project
 *   (paused minutes added to the ones there) then cannot lose another writer's change
 * @param {{ now?: Date, reason?: string|null, userApproved?: string|null,
 *   criticLastOf?: ((dir: string, project: Record<string, any>) => ({ n: number, bar: number, below: any[] }|null))|null,
 *   sessionStartOf?: ((dir: string) => string|null)|null, pausesMayDrop?: boolean,
 *   doneCheckOf?: ((dir: string) => ({ message: string, what: string }|null))|null }} [opts]
 *   criticLastOf reads the last critic round (wiki.mts criticLastAt); without it no round counts as logged.
 *   doneCheckOf: what still blocks `stage=done` (commands/project.mts: the newest playtest report's asset and animation
 *   warnings), or null; a block is refused unless the user's words are given, and then noted.
 *   sessionStartOf reads the latest session start (default: the hook heartbeat, budget.mts lastSessionStart).
 *   pausesMayDrop: `pixelriver budget pause --until` sets the paused minutes to a deadline the user or host gave, lower too.
 *   styleName: the style atlas (an id's style name, or null), which a `style` set here is checked against (commands/project.mts
 *   passes it; without it the record's shape alone is checked).
 *   startCheckOf: where a new game's start stands (game-start.mts startCheck, from commands/project.mts), or null for
 *   any other project: a stage past the interview is refused with what the start still owes, and takes the owner's
 *   go-ahead in their words (kept as `start.build`) unless they ordered the build, it is hands-off or the run is
 *   unattended. `handsOff=true` / `control=hands-off` takes the owner's words whoever calls (kept as `start.handsOff`),
 *   as do `look=waived` (`start.look`), `build=ordered` (`start.order`) and a yes to paid calls (`services.paid=approved`,
 *   a service's budget: kept on this machine, commands/project.mts); `start` is never set by hand, and no two of them are
 *   set in one command. `build=null` takes an order back, and with it the start made on it.
 */
export function setProject(dir: string, ...rest: [assignments: Assignments, opts?: SetOptions]): { project: Record<string, any>; changed: string[]; notes: string[] } {
  // outside a project nothing is made, not even the lock folder
  if (!existsSync(path.join(dir, PROJECT_FILE))) throw new Error(notAProject(dir));
  // one writer at a time: two `project set` runs at once must not lose either's keys
  return withLock(projectLock(dir), () => setProjectUnlocked(dir, ...rest), { what: PROJECT_FILE });
}

function setProjectUnlocked(dir: string, given: Assignments, { now = new Date(), reason = null, userApproved = null, criticLastOf = null, sessionStartOf = lastSessionStart, pausesMayDrop = false, doneCheckOf = null, styleName = null, startCheckOf = null }: SetOptions = {}) {
  const project = readProject(dir);
  const original = structuredClone(project);
  const assignments = typeof given === 'function' ? given(structuredClone(project)) : given;
  if (!Array.isArray(assignments)) throw new Error('setProject takes a list of key=value assignments (or a function that returns one)');
  const stageBefore = project.stage;
  // a budget that existed before this command (written by hand, or by an earlier set): its clock is not started now
  const hadBudget = Boolean(project.budget && typeof project.budget === 'object' && !Array.isArray(project.budget) && typeof project.budget.hours === 'number' && project.budget.hours > 0);
  const aliasNotes = adoptBudgetStartAlias(project);
  const malformedNotes: string[] = [];
  let parsed: Assignment[] = assignments.map(parseAssignment).map(({ key, value, malformed }) => {
    const k = key.join('.');
    if (malformed && k === 'traits') throw new Error(`${traitsProblem(value)}: the value is not valid JSON (${malformed})`);
    if (malformed) malformedNotes.push(`warning: ${k}: the value starts with "${value.trim()[0]}" but is not valid JSON (${malformed}), so it was stored as the text ${JSON.stringify(value).slice(0, 80)}; check its quoting for your shell (PowerShell: wrap it in single quotes)`);
    if (BUDGET_NUMBERS.has(k) || (key[0] === 'budget' && key[1] === 'caps' && key.length === 3)) return { key, value: coerceNumber(value) };
    if (TIME_KEYS.has(k) && value === 'now') return { key, value: isoDateTime(now) };
    // an object value loses its null leaves (and the objects that leaves empty); one with nothing left is a null: the
    // checks below see the value as it will be written
    return { key, value: withoutNulls(value) ?? null };
  });
  // the user's own words, for a clock cut short, the start of the build or a done gate's blocker
  const approval = userApproval({ reason, userApproved });
  for (const { key, value } of parsed) {
    if (key.length === 1 && key[0] === 'control' && value !== null && !CONTROL_LEVELS.includes(value)) {
      throw new Error(`control must be one of ${CONTROL_LEVELS.join(', ')} (got ${JSON.stringify(value)})`);
    }
  }
  parsed = controlInStep(parsed, project);
  if (parsed.some(({ key }) => key[0] === 'start')) throw new Error(START_BY_HAND);
  /** The assignment of one of OWNER_SAYS in this command, checked, or null. */
  const ownerSays = (name: keyof typeof OWNER_SAYS) => {
    const own = OWNER_SAYS[name];
    const sets = parsed.filter(({ key }) => key[0] === name);
    const set = sets[0] ?? null;
    if (set && !(sets.length === 1 && set.key.length === 1 && (set.value === own.value || set.value === null))) {
      throw new Error(`${name} must be ${own.value} (pixelriver project set ${name}=${own.value} --user-approved "<their words>": ${own.said}) or null (${own.back}), once (got ${sets.map(({ key, value }) => `${key.join('.')}=${JSON.stringify(value)}`).join(' ')})`);
    }
    if (set?.value === own.value) {
      if (approval.error) throw new Error(approval.error);
      if (!approval.words) throw new Error(own.refusal);
    }
    return set;
  };
  const lookSet = ownerSays('look');
  const orderSet = ownerSays('build');
  const waivesLook = lookSet?.value === 'waived';
  const ordersBuild = orderSet?.value === 'ordered';
  parsed = parsed.filter((a) => a !== lookSet && a !== orderSet);
  for (const { key, value } of parsed) {
    if (key.length === 1 && key[0] === 'mode' && !MODES.includes(value)) {
      throw new Error(`mode must be one of ${MODES.join(', ')} (got ${JSON.stringify(value)})`);
    }
    // no command turns a new game into an onboarded one (pixelriver wiki lint reads log.md for the same fact), or
    // lowers the record of the PixelRiver that made it (feedback and the learnings store read it)
    if (key.length === 1 && key[0] === 'mode' && value === 'existing' && project.mode !== 'existing') {
      throw new Error('mode cannot be switched to "existing": this project was made by pixelriver init as a new game; an onboarded game is set up with pixelriver init --mode existing');
    }
    if (key.length === 1 && key[0] === 'pixelriver_version' && !(typeof value === 'string' && versionAtLeast(value, project.pixelriver_version))) {
      throw new Error(`pixelriver_version cannot be lowered or cleared (it is ${JSON.stringify(project.pixelriver_version)}, the PixelRiver that made this project)`);
    }

    const allowed = ENUM_KEYS.get(key.join('.')) ?? (isProviderPolicyKey(key) ? PROVIDER_POLICY.values : undefined);
    if (allowed && value !== null && !allowed.includes(value)) {
      throw new Error(`${key.join('.')} must be one of ${allowed.join(', ')} (got ${JSON.stringify(value)})`);
    }
  }
  // a provider's own policy set through a whole object (services.meshy={"onOutOfCredits":"halt"}) is checked by its
  // final value too
  const touched = parsed.filter(({ key }) => key[0] === 'services' && (key.length < 3 || isProviderPolicyKey(key)));
  if (touched.length) {
    let after = Object.fromEntries(Object.entries(project));
    for (const { key, value } of parsed) after = withValue(after, key, value);
    const services: Record<string, unknown> = after.services && typeof after.services === 'object' && !Array.isArray(after.services) ? after.services : {};
    const all = touched.some(({ key }) => key.length === 1);
    const ids = new Set(touched.map(({ key }) => key[1]));
    for (const [id, svc] of Object.entries(services)) {
      if (!all && !ids.has(id)) continue;
      if (!svc || typeof svc !== 'object' || Array.isArray(svc) || !Object.hasOwn(svc, PROVIDER_POLICY.leaf)) continue;
      const v = fieldOf(svc, PROVIDER_POLICY.leaf);
      if (v !== null && !(PROVIDER_POLICY.values as readonly unknown[]).includes(v)) {
        throw new Error(`services.${id}.${PROVIDER_POLICY.leaf} must be one of ${PROVIDER_POLICY.values.join(', ')} (got ${JSON.stringify(v)})`);
      }
    }
  }
  // a whole object set at once (sourcing={"reviewer":"agnet"}) is checked by its final values too
  for (const { key, value } of parsed) {
    const holds = [...ENUM_KEYS.keys()].find((enumKey) => enumKey.startsWith(`${key.join('.')}.`));
    if (holds && value !== null && (typeof value !== 'object' || Array.isArray(value))) throw new Error(`${key.join('.')} must be an object (it holds ${holds})`);
  }
  for (const [enumKey, allowed] of ENUM_KEYS) {
    const touched = parsed.some(({ key }) => enumKey === key.join('.') || enumKey.startsWith(`${key.join('.')}.`));
    if (!touched) continue;
    const parts = enumKey.split('.');
    let after = Object.fromEntries(Object.entries(project));
    for (const { key, value } of parsed) after = withValue(after, key, value);
    const v = parts.reduce<unknown>((o, k) => (o && typeof o === 'object' ? fieldOf(o, k) : undefined), after);
    if (v !== undefined && v !== null && !(allowed as readonly unknown[]).includes(v)) {
      throw new Error(`${enumKey} must be one of ${allowed.join(', ')} (got ${JSON.stringify(v)})`);
    }
  }
  // the person's own words take effect only once they confirm the rule said back: new words or aspects clear `confirmed`
  const cleared = approvalClears(project, parsed);
  parsed = [...parsed, ...cleared.assignments];
  malformedNotes.push(...cleared.notes);
  let after = Object.fromEntries(Object.entries(project));
  for (const { key, value } of parsed) after = withValue(after, key, value);
  const roots = new Set(parsed.map(({ key }) => key[0]));
  if (roots.has('traits')) {
    const why = traitsProblem(after.traits);
    if (why) throw new Error(why);
  }
  const field = fieldProblem(after, roots, styleName) ?? allowanceProblem(after, parsed);
  if (field) throw new Error(field);
  // a hands-off build takes the owner's own words (kept as start.handsOff) whenever a command names control or handsOff
  // and leaves the build hands-off: the first set, the same set again (the command this machine's record is written
  // by, commands/project.mts) and any other form that would confirm a value project.json already carries
  const turnsHandsOff = (roots.has('control') || roots.has('handsOff')) && controlOf(after) === 'hands-off';
  let handsOffWords: string | null = null;
  if (turnsHandsOff) {
    if (approval.error) throw new Error(approval.error);
    if (!approval.words) throw new Error(HANDS_OFF_REFUSAL);
    handsOffWords = approval.words;
  }
  // so does a yes to paid calls, whenever a command names one: paid services approved, or a service's budget
  const names = parsed.map(({ key }) => key.join('.'));
  const allows = [...consentValues(after)].filter(([k, v]) => k.startsWith('services.') && grants(k, v) && touchesConsent(names, k)).map(([k]) => k);
  if (allows.length) {
    if (approval.error) throw new Error(approval.error);
    if (!approval.words) throw new Error(paidRefusal(allows.join(' and '), assignments.filter((a) => allows.some((k) => touchesConsent([a.split('=')[0].trim()], k))).join(' ')));
    if (turnsHandsOff || waivesLook || ordersBuild || roots.has('stage')) throw new Error(apartRefusal(allows[0]));
  }
  if (waivesLook && (turnsHandsOff || ordersBuild)) throw new Error(apartRefusal('look'));
  if (ordersBuild && turnsHandsOff) throw new Error(apartRefusal('build'));
  if (orderSet && roots.has('stage')) throw new Error(apartRefusal('stage'));
  if (ordersBuild && startCheckOf && !startCheckOf(dir, original)) throw new Error(ORDER_TOO_LATE);
  // the time budget is checked as a whole, with the values it will have
  if (roots.has('budget')) {
    for (const { key, value } of parsed) {
      const why = key[0] === 'budget' ? retiredSetting(key.join('.'), value, { before: fieldOf(original.budget, 'by') }) : null;
      if (why) throw new Error(why);
    }
    // the approvals hold the user's words, quoted through --user-approved: a set by hand (budget.approvals=…, or a
    // whole budget object without them) would forge or erase them; clearing the whole budget is the clock check's (below)
    if (isRecord(after.budget)) {
      for (const k of RECORD_KEYS) {
        if (JSON.stringify(original.budget?.[k]) !== JSON.stringify(after.budget[k])) {
          throw new Error(`budget.${k} is written by PixelRiver (pixelriver project set budget.<key>=<value> --user-approved "<the user's words>" adds an entry), not set by hand; set the other budget keys one by one (budget.<key>=<value>)`);
        }
      }
    }
    validateBudget(after.budget, { now });
  }
  const changed: string[] = [];
  let handsOffNote: string | null = null;
  let lookNote: string | null = null;
  let orderNote: string | null = null;
  for (const { key, value } of parsed) {
    // `<key>=null` (or an object of nothing but nulls) removes the key and the parent objects it leaves empty, and an
    // object value has lost its null leaves: no null is written in a key's place (an array keeps its items as given)
    if (value === null) {
      if (removeKey(project, key)) changed.push(key.join('.'));
      continue;
    }
    let obj = project;
    for (const k of key.slice(0, -1)) {
      if (!obj[k] || typeof obj[k] !== 'object' || Array.isArray(obj[k])) obj[k] = {};
      obj = obj[k];
    }
    const last = key[key.length - 1];
    if (JSON.stringify(obj[last]) !== JSON.stringify(value)) changed.push(key.join('.'));
    obj[last] = value;
  }
  // an engine named after init takes the platform with it, as init's own --engine does, unless this command sets both
  const desktop = isDesktopEngine(project.engine);
  if (roots.has('engine') && !roots.has('platform') && desktop !== isDesktopEngine(original.engine)) {
    project.platform = desktop ? 'desktop' : 'web';
    if (project.platform !== original.platform) changed.push('platform');
  }
  for (const k of aliasNotes.keys) changed.push(k);
  if (handsOffWords) {
    recordStart(project, 'handsOff', { userApproved: handsOffWords, at: isoDateTime(now) }, changed);
    handsOffNote = `hands-off build, from the owner's words ("${handsOffWords}"): no read-back reply, look pick or finding waits for them. If those words were about one choice and not the whole build, undo it now: pixelriver project set handsOff=false`;
  } else if (controlOf(project) !== 'hands-off' && isRecord(project.start) && project.start.handsOff !== undefined) {
    // the build is no longer hands-off: the words that made it one go with it
    delete project.start.handsOff;
    if (!Object.keys(project.start).length) delete project.start;
    changed.push('start.handsOff');
  }
  if (waivesLook && approval.words) {
    recordStart(project, 'look', { waived: true, userApproved: approval.words, at: isoDateTime(now) }, changed);
    lookNote = `no target images, from the owner's words ("${approval.words}"): the build does not wait for a look review. If they did not say that, take it back now: pixelriver project set look=null`;
  } else if (lookSet && isRecord(project.start) && project.start.look !== undefined) {
    delete project.start.look;
    if (!Object.keys(project.start).length) delete project.start;
    changed.push('start.look');
  }
  if (ordersBuild && approval.words) {
    recordStart(project, 'order', { userApproved: approval.words, at: isoDateTime(now) }, changed);
    orderNote = `the owner ordered the build ("${approval.words}"), kept as start.order: it waits for no look and no yes. Write the design pages and the plan, tell them your reading in one message and go on: pixelriver project set stage=building. The order by itself allows no spending: where its own words name a service and a sum, or say paid services are fine, record that from them without asking again, in a command of its own (pixelriver-services rule 5). If they did not order it, take it back now: pixelriver project set build=null`;
  } else if (orderSet && isRecord(project.start) && isRecord(project.start.order) && project.start.order.takenBack === undefined) {
    // the record stays, marked: a game whose code has begun is before its build again (game-start.mts beforeBuild)
    recordStart(project, 'order', { ...project.start.order, takenBack: isoDateTime(now) }, changed);
    const started = isRecord(project.start.build) && project.start.build.by === 'ordered';
    if (started) {
      delete project.start.build;
      project.stage = 'interviewing';
      changed.push('start.build', 'stage');
    }
    orderNote = `the order to build is taken back${started ? ', and the start made on it: what is built stays, with no more code' : ', with no code'} until the owner approved the look and the design (pixelriver-new-game, the interview)`;
  }
  let sessionStart: string | null = null;
  try {
    sessionStart = sessionStartOf ? sessionStartOf(dir) : null;
  } catch {
    sessionStart = null; // no heartbeat: the clock starts as before
  }
  const kept = budgetBookkeeping(project, parsed, changed, now, { hadBudget, sessionStart, heldSince: holdSince(dir) });
  const notes = [...malformedNotes, ...aliasNotes.notes, ...kept.notes, ...(handsOffNote ? [handsOffNote] : []), ...(lookNote ? [lookNote] : []), ...(orderNote ? [orderNote] : [])];
  // a running clock cut short (fewer hours, a cleared budget, an earlier start, fewer paused minutes), checked on the
  // project as it will be written: the user's words only, recorded in budget.approvals
  const cut = clockCut(original, project, { pausesMayDrop });
  if (cut.length) {
    if (approval.error) throw new Error(approval.error);
    if (!approval.words) throw new Error(clockRefusal(cut[0], cutAssignment(cut[0], parsed)));
    const records = cut.filter((c) => c.key !== 'budget').map((c) => ({ key: c.key, value: c.value, was: c.was, userApproved: approval.words, at: isoDateTime(now) }));
    if (records.length) appendRecords(project, 'approvals', records, changed);
    for (const c of cut) notes.push(clockCutNote(c, approval.words));
  }
  // a start before pixelriver init, the first one too (clockCut guards only a running clock): the user's words only
  const early = cut.some((c) => c.key === 'startedAt') ? null : startBeforeInit(original, project, parsed.map(({ key }) => key.join('.')), { sessionStart });
  if (early) {
    if (approval.error) throw new Error(approval.error);
    if (!approval.words) throw new Error(startBeforeInitRefusal(early));
    appendRecords(project, 'approvals', [{ key: 'startedAt', value: early.value, was: early.floor, userApproved: approval.words, at: isoDateTime(now) }], changed);
    notes.push(`this start is ${early.minutes} min before ${early.from === 'init' ? 'pixelriver init' : 'this session\'s start'} (${early.floor}), at the user's request ("${approval.words}"), recorded in budget.approvals`);
  }
  // a start set by hand (budget.startedAt, or a whole budget object that holds one): what it means now, in minutes used
  const setsStart = parsed.some(({ key, value }) => key.join('.') === 'budget.startedAt' || (key.join('.') === 'budget' && value !== null && typeof value === 'object' && !Array.isArray(value) && 'startedAt' in value));
  if (setsStart && original.budget?.startedAt !== project.budget?.startedAt) {
    const clock = budgetClock(budgetOf(project), now);
    if (clock?.known && clock.elapsed !== undefined && clock.left !== undefined) notes.push(`the budget clock starts at ${project.budget.startedAt}: ${clock.elapsed} of ${clock.total} min already used${clock.left > 0 ? `, ${clock.left} left` : ', none left'} (pixelriver budget shows the schedule)`);
  }
  // the owner's time not used up when the stage moves into Finishing: said, never held (their own words end the build)
  if (parsed.some(({ key }) => key.length === 1 && key[0] === 'stage') && !kept.startedNow && !approval.words) {
    let criticLast: CriticLast | null = null;
    try {
      criticLast = criticLastOf ? criticLastOf(dir, project) : null;
    } catch {
      criticLast = null; // an unreadable critic log counts as none logged
    }
    const left = timeLeftNote(withHold(project, holdSince(dir), now), stageBefore, { now, criticLast });
    if (left) notes.push(left);
  }
  // the start of a new game (game-start.mts): a stage past the interview (building, and finishing or done as well)
  // waits for what the start still owes (the design written, the look locked or waived, a sent round answered), and
  // takes the owner's go-ahead (their reply to the read-back) unless they ordered the build or it was hands-off before
  // this command, or the run is unattended. The start is its own command: its words are not those of a hands-off build
  // or a waiver
  if (startCheckOf && typeof project.stage === 'string' && ['building', 'finishing', 'done'].includes(project.stage) && parsed.some(({ key }) => key.length === 1 && key[0] === 'stage')) {
    const start = startCheckOf(dir, original);
    if (start) {
      if (roots.has('control') || roots.has('handsOff') || lookSet) throw new Error(apartRefusal('stage'));
      // the start is stage=building and no other: a later stage has nothing to finish, and its own words (an accepted
      // done blocker) are not the go-ahead
      if (project.stage !== 'building') throw new Error(start.first);
      if (start.refusal) throw new Error(start.refusal);
      const at = isoDateTime(now);
      if (start.by === 'owner') {
        if (approval.error) throw new Error(approval.error);
        // a press of "Approve and build" in Studio is their yes by itself; a reply beside it is quoted, so it was read
        const press = start.press;
        const stands = press?.state === 'stands' ? press : null;
        // the button's own label is no reply of theirs
        const said = press && /^\W*approve and build\W*$/i.test(approval.words ?? '') ? null : approval.words;
        if (!said && (!stands || stands.reply)) throw new Error(start.goAhead);
        const words = stands ? `Approve and build (pressed in Studio)${said ? `: ${said}` : ''}` : said;
        recordStart(project, 'build', { userApproved: words, at, ...(stands ? { studioRound: stands.round } : {}), ...start.record }, changed);
        if (start.note) notes.push(start.note);
        notes.push(`the build starts on the owner's go-ahead, kept as start.build and shown by pixelriver status: "${words}"`);
      } else {
        recordStart(project, 'build', { by: start.by, at, ...start.record }, changed);
        if (start.by === 'ordered') notes.push(`the build starts on the owner's order ("${start.record.words}"), kept as start.build and shown by pixelriver status; the look goes to them beside it (pixelriver guide one-shot)`);
      }
    }
  }
  // the done gate's playtest part: checked on the stage as it will be written, before anything is
  if (doneCheckOf && project.stage === 'done' && stageBefore !== 'done' && parsed.some(({ key }) => key.length === 1 && key[0] === 'stage')) {
    let blocked: { message: string; what: string } | null = null;
    try {
      blocked = doneCheckOf(dir);
    } catch {
      blocked = null; // an unreadable report blocks nothing
    }
    if (blocked) {
      if (approval.error) throw new Error(approval.error);
      if (!approval.words) throw new Error(blocked.message);
      notes.push(`stage=done with ${blocked.what} still open, because the user asked ("${approval.words}")`);
    }
  }
  if (changed.length) writeProject(dir, project);
  return { project, changed, notes };
}

/**
 * The assignment a refusal names for a clock cut short (budget.mts clockCut entry): the one the command gave for that
 * key ("budget.hours=null", "budget=null"), else the value it leaves ("budget.startedAt=<the start it moved to>").
 */
function cutAssignment(c: ReturnType<typeof clockCut>[number], parsed: Assignment[]) {
  const keys = c.key === 'budget' ? ['budget', 'budget.hours'] : [`budget.${c.key}`];
  const cleared = parsed.find(({ key, value }) => value === null && keys.includes(key.join('.')));
  if (cleared) return `${cleared.key.join('.')}=null`;
  return c.key === 'budget' ? 'budget=null' : `budget.${c.key}=${c.value}`;
}

/** Push records onto `budget.<key>` (approvals), oldest dropped past 100. Mutates `project` and `changed`. */
function appendRecords(project: ReturnType<typeof readProject>, key: string, entries: Record<string, unknown>[], changed: string[]) {
  const b = project.budget;
  if (!isRecord(b)) return;
  b[key] = [...(Array.isArray(b[key]) ? b[key] : []), ...entries].slice(-100);
  if (!changed.includes(`budget.${key}`)) changed.push(`budget.${key}`);
}

/**
 * `budget.start` / `budget.started`, spellings an agent may have written by hand: moved into `budget.startedAt` (when
 * that is unset and the value is a time), so the clock, `pixelriver status` and the final note read one start, and later
 * `pixelriver project set budget.*` calls are not refused. Mutates `project`; returns notes and the keys it changed.
 */
function adoptBudgetStartAlias(project: ReturnType<typeof readProject>) {
  const b = project.budget;
  const out: { notes: string[]; keys: string[] } = { notes: [], keys: [] };
  if (!b || typeof b !== 'object' || Array.isArray(b)) return out;
  for (const k of ['start', 'started']) {
    if (!Object.hasOwn(b, k)) continue;
    const ms = typeof b[k] === 'string' ? Date.parse(b[k]) : NaN;
    if (!b.startedAt && Number.isFinite(ms)) {
      b.startedAt = isoDateTime(new Date(ms));
      out.keys.push('budget.startedAt');
      out.notes.push(`budget.${k} (written by hand) is now budget.startedAt=${b.startedAt}`);
    } else out.notes.push(`budget.${k} (written by hand) was removed: the clock reads budget.startedAt${b.startedAt ? ` (${b.startedAt})` : ''}`);
    out.keys.push(`budget.${k}`);
    delete b[k];
  }
  return out;
}

/** What the clock start note says of where it starts. */
const START_FROM = Object.freeze({
  init: "pixelriver init's time, so the interview counts",
  session: "this session's start: pixelriver init ran in an earlier session (a services-only setup, say), whose time does not count",
  now: 'now',
});

/**
 * Leave a stretch nobody worked out of the budget clock: an hour or more with no sign of work before `now`
 * (budget.mts lastWorkAt, idlePause) is added to budget.pausedMinutes, with a budget.pauses entry "nobody at work".
 * Called when work starts again (a session starts, the owner writes), before anything of that run is written. Writes
 * only when there is a stretch to leave out, under the project lock (a second caller at once finds it left out). Nothing
 * while the owner's pause stands: the clock stands still then, and leaveOutHold writes that time off whole.
 * @returns the minutes left out, 0 when none
 */
export function leaveOutIdle(root: string, { now = new Date() }: { now?: Date } = {}): number {
  if (!existsSync(path.join(root, PROJECT_FILE)) || holdSince(root) !== null) return 0;
  const project = readProject(root);
  const b = budgetOf(project);
  if (!b || !b.startedAt || b.doneAt) return 0; // no clock runs: nothing is read
  // the wiki where project.json puts it, when that is inside the project (read only for its times)
  const given = fieldOf(project.paths, 'wiki');
  const wiki = typeof given === 'string' && given && !path.isAbsolute(given) && !path.relative(root, path.join(root, given)).startsWith('..') ? path.join(root, given) : path.join(root, 'pixelriver', 'wiki');
  const lastWork = lastWorkAt(root, { wiki, enough: now.getTime() - IDLE_GAP_MIN * 60_000 });
  if (!idlePause(project, lastWork, now)) return 0;
  let added = 0;
  setProject(root, (p) => {
    const pause = idlePause(p, lastWork, now);
    if (!pause) return [];
    added = pause.minutes;
    return pauseSets(p, added, IDLE_REASON, now);
  }, { now });
  return added;
}

/** The assignments that leave `minutes` out of the budget clock of `p`, with their reason. */
function pauseSets(p: ReturnType<typeof readProject>, minutes: number, reason: string, now: Date): string[] {
  const total = Math.round(((Number(p.budget.pausedMinutes) || 0) + minutes) * 100) / 100;
  const had = Array.isArray(p.budget.pauses) ? p.budget.pauses : [];
  return [`budget.pausedMinutes=${total}`, `budget.pauses=${JSON.stringify([...had, { minutes, reason, at: isoDateTime(now) }].slice(-MAX_PAUSES))}`];
}

/**
 * Leave the owner's pause that stands out of the budget clock, as the clock was read meanwhile (budget.mts holdMinutes):
 * `pixelriver hold --end` calls it before it removes the record, so one cut short between the two counts nothing twice.
 * @returns the minutes left out, 0 when no clock ran
 */
export function leaveOutHold(root: string, { now = new Date() }: { now?: Date } = {}): number {
  const since = holdSince(root);
  const minutes = (p: ReturnType<typeof readProject>) => Math.floor(holdMinutes(p, since, now) * 100) / 100;
  if (since === null || !(minutes(readProject(root)) > 0)) return 0;
  let added = 0;
  setProject(root, (p) => {
    added = minutes(p);
    return added > 0 ? pauseSets(p, added, HOLD_REASON, now) : [];
  }, { now });
  return added;
}

/**
 * The budget clock: a first `budget.hours` records `budget.startedAt` (budget.mts initialStart: init's time, or a later
 * session's start, or now); `stage=done` records `budget.doneAt` (the clock stops), and leaving done clears it and
 * leaves the minutes at done out of the clock (budget.pausedMinutes, plus a budget.pauses entry "idle after done"), so
 * time the owner spent away from a finished game is not build time. A budget that was already there without a start
 * (written by hand) starts at pixelriver init's time (`created`), never at this command's time. Mutates `project` and
 * `changed`; returns the notes to print and whether the clock started now (at this command's time).
 */
function budgetBookkeeping(project: ReturnType<typeof readProject>, parsed: Assignment[], changed: string[], now: Date, { hadBudget = false, sessionStart = null, heldSince = null }: { hadBudget?: boolean; sessionStart?: string | null; heldSince?: number | null } = {}) {
  const notes: string[] = [];
  const out = { notes, startedNow: false };
  const b = project.budget;
  if (!b || typeof b !== 'object' || Array.isArray(b) || typeof b.hours !== 'number' || !(b.hours > 0)) return out;
  const setKey = (k: string) => parsed.some(({ key }) => key.join('.') === k);
  if (!b.startedAt) {
    const created = Date.parse(project.created ?? '');
    const fromInit = (hadBudget || (setKey('stage') && project.stage === 'done')) && Number.isFinite(created) && created <= now.getTime();
    const start: { at: string; from: 'created' } | ReturnType<typeof initialStart> = fromInit ? { at: isoDateTime(new Date(created)), from: 'created' } : initialStart(project, now, { sessionStart });
    b.startedAt = start.at;
    out.startedNow = start.from === 'now';
    changed.push('budget.startedAt');
    notes.push(
      start.from === 'created'
        ? `the budget had no start time: its clock counts from pixelriver init's time (${start.at}, project.json created); if the build started later, set it: pixelriver project set budget.startedAt=<ISO time>`
        : `the budget clock starts at ${start.at} (${START_FROM[start.from]}); another start: pixelriver project set budget.startedAt=<ISO time>`,
    );
  }
  if (setKey('stage') && !setKey('budget.doneAt')) {
    if (project.stage === 'done' && !b.doneAt) {
      b.doneAt = isoDateTime(now);
      changed.push('budget.doneAt');
      const used = Math.max(0, Math.floor((now.getTime() - Date.parse(b.startedAt)) / 60000 - (Number(b.pausedMinutes) || 0) - holdMinutes(project, heldSince, now)));
      if (Number.isFinite(used)) notes.push(`the budget clock stopped: done in ${used} of ${Math.round(b.hours * 60)} min (budget.doneAt)`);
    } else if (project.stage !== 'done' && b.doneAt) {
      const idle = Math.floor((now.getTime() - Date.parse(b.doneAt)) / 60000);
      delete b.doneAt;
      changed.push('budget.doneAt');
      if (Number.isFinite(idle) && idle > 0 && !setKey('budget.pausedMinutes') && !setKey('budget.pauses')) {
        b.pausedMinutes = Math.round(((Number(b.pausedMinutes) || 0) + idle) * 100) / 100;
        b.pauses = [...(Array.isArray(b.pauses) ? b.pauses : []), { minutes: idle, reason: IDLE_AFTER_DONE, at: isoDateTime(now) }].slice(-500);
        changed.push('budget.pausedMinutes', 'budget.pauses');
        notes.push(`the budget clock runs again (stage is no longer done); the ${idle} min the game stood at done are left out of it (budget.pauses: ${IDLE_AFTER_DONE})`);
      } else notes.push('the budget clock runs again (stage is no longer done)');
    }
  }
  return out;
}
