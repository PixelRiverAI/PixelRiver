// pixelriver/project.json: locate, read, update.
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  IDLE_AFTER_DONE, RECORD_KEYS, budgetClock, budgetOf, clockCut, clockCutNote, clockRefusal, coerceNumber, earlyFinishNote, floorLoweredNote, fmtClock,
  initialStart, lastSessionStart, stageGate, startBeforeInit, startBeforeInitRefusal, userApproval, validateBudget, windowLowered, windowOrderRefusal,
  windowRefusal,
} from './budget.mts';
import { isIsoDateTime, isoDateTime } from './dates.mts';
import { errorMessage, field as fieldOf, isRecord } from './guards.mts';
import { styleProblem } from './game-style.mts';
import { LOCK_DIR, withLock } from './wiki-learn.mts';
import { writeJsonAtomic } from './services/fsutil.mts';
import { PROJECT_FILE, notAProject, readProject } from './project-root.mts';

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

// the first segment is a word; later ones may start with a digit (services.3ds-max.why, aspects.3d-models.mode)
const KEY_RE = /^[A-Za-z_][\w-]*(\.[A-Za-z0-9_][\w-]*)*$/;
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);
/** Top-level keys that are always strings (a JSON string literal is unwrapped; `null` removes the key). */
const STRING_KEYS = new Set(['title', 'engine', 'platform', 'mode', 'stage']);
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
  // where an object's menu shows in the Play window's Edit mode when the owner has not chosen (play.mts OBJECT_MENU_PLACES)
  ['play.objectMenu', ['auto', 'game', 'panel', 'both']],
]);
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
type WindowMove = ReturnType<typeof windowLowered>[number];
type CriticLast = NonNullable<NonNullable<Parameters<typeof stageGate>[2]>['criticLast']>;
/** What setProject takes besides the assignments (see its comment). */
type SetOptions = {
  now?: Date; force?: boolean; reason?: string | null; userApproved?: string | null;
  criticLastOf?: ((dir: string, project: ReturnType<typeof readProject>) => CriticLast | null) | null;
  sessionStartOf?: ((dir: string) => string | null) | null; pausesMayDrop?: boolean;
  doneCheckOf?: ((dir: string) => { message: string; what: string } | null) | null;
  styleName?: ((id: string) => string | null) | null;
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
const BUDGET_NUMBERS = new Set(['budget.hours', 'budget.playtimeMinutes', 'budget.pausedMinutes', 'budget.floorAt']);
/** Settings that hold a time ("now" is the current time). */
const TIME_KEYS = new Set(['budget.startedAt', 'budget.doneAt', 'orchestration.at', 'orchestration.costNoticeAt']);

/**
 * The checks on the project.json fields other tracks read (handsOff, hooks.keepGoing, orchestration, paths, style), on
 * the project as it will be written: an Error message, or null. orientation and orchestration.mode are ENUM_KEYS.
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
 * "idle after done"). Under a budget, `stage=finishing|done` before the quality floor is refused (nothing is written)
 * unless the early-finish exception applies (budget.mts floorException), or the user asked for it (`reason` "user: <their words>"
 * or `userApproved`: recorded in budget.forced); `force` alone, or the round cap as the reason, never sets it
 * (budget.mts stageGate). A clock this command starts now (a hand-written budget with no start and no pixelriver init time)
 * is never held: it has no time to go by. Moving the quality window earlier (`budget.floorAt` or
 * `budget.caps.lastRoundAt` below its derived default, `budget.caps.criticRoundMinLeft` raised until the last round's
 * window opens sooner) takes the user's words too (recorded in budget.approvals), and the floor never goes before the
 * last critic round's window. So does cutting a running clock short: fewer `budget.hours`, a cleared budget, an
 * earlier `budget.startedAt`, fewer `budget.pausedMinutes` (budget.mts clockCut), and setting a `budget.startedAt`
 * before pixelriver init (`created`), or a first one before this session's start when init ran in an earlier session,
 * the first start too (budget.mts startBeforeInit); a start set by hand prints the minutes it already counts as used.
 * `budget.forced` and `budget.approvals` are PixelRiver's records: never set by hand. `traits` must be a list of words.
 * @param dir project root
 * @param {string[]|((project: Record<string, any>) => string[])} assignments the assignments, or a function that
 *   returns them from the project as just read under the project lock (a copy): a value worked out from the project
 *   (paused minutes added to the ones there) then cannot lose another writer's change
 * @param {{ now?: Date, force?: boolean, reason?: string|null, userApproved?: string|null,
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
 */
export function setProject(dir: string, ...rest: [assignments: Assignments, opts?: SetOptions]): { project: Record<string, any>; changed: string[]; notes: string[] } {
  // outside a project nothing is made, not even the lock folder
  if (!existsSync(path.join(dir, PROJECT_FILE))) throw new Error(notAProject(dir));
  // one writer at a time: two `project set` runs at once must not lose either's keys
  return withLock(projectLock(dir), () => setProjectUnlocked(dir, ...rest), { what: PROJECT_FILE });
}

function setProjectUnlocked(dir: string, given: Assignments, { now = new Date(), force = false, reason = null, userApproved = null, criticLastOf = null, sessionStartOf = lastSessionStart, pausesMayDrop = false, doneCheckOf = null, styleName = null }: SetOptions = {}) {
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
  // the user's own words, for a window setting lowered or a stage set before the quality floor
  const approval = userApproval({ reason, userApproved });
  for (const { key, value } of parsed) {
    if (key.length === 1 && key[0] === 'control' && value !== null && !CONTROL_LEVELS.includes(value)) {
      throw new Error(`control must be one of ${CONTROL_LEVELS.join(', ')} (got ${JSON.stringify(value)})`);
    }
  }
  parsed = controlInStep(parsed, project);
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
  let after = Object.fromEntries(Object.entries(project));
  for (const { key, value } of parsed) after = withValue(after, key, value);
  const roots = new Set(parsed.map(({ key }) => key[0]));
  if (roots.has('traits')) {
    const why = traitsProblem(after.traits);
    if (why) throw new Error(why);
  }
  const field = fieldProblem(after, roots, styleName);
  if (field) throw new Error(field);
  // the time budget is checked as a whole, with the values it will have
  const approvals: Array<{ key: WindowMove['key']; value: number; default: number; userApproved: string; at: string }> = [];
  const moved: WindowMove[] = []; // the windowLowered entries the user approved, for the notes
  if (roots.has('budget')) {
    // the stages forced and the approvals hold the user's words, quoted through --reason / --user-approved: a set by
    // hand (budget.forced=…, or a whole budget object without them) would forge or erase them; clearing the whole
    // budget is the clock check's (below)
    if (isRecord(after.budget)) {
      for (const k of RECORD_KEYS) {
        if (JSON.stringify(original.budget?.[k]) !== JSON.stringify(after.budget[k])) {
          throw new Error(`budget.${k} is written by PixelRiver (${k === 'forced' ? 'pixelriver project set stage=… --reason "user: <the user\'s words>"' : 'pixelriver project set budget.<key>=<value> --user-approved "<the user\'s words>"'} adds an entry), not set by hand; set the other budget keys one by one (budget.<key>=<value>)`);
        }
      }
    }
    validateBudget(after.budget, { now });
    // the quality window (budget.floorAt, budget.caps.lastRoundAt, budget.caps.criticRoundMinLeft) moves earlier only at
    // the user's request, and the floor never before the last critic round's window
    for (const w of windowLowered(original, after, parsed.map(({ key }) => key.join('.')))) {
      if (w.beforeWindow) throw new Error(windowOrderRefusal(w));
      if (approval.error) throw new Error(approval.error);
      if (!approval.words) throw new Error(windowRefusal(w));
      approvals.push({ key: w.key, value: w.value, default: w.default, userApproved: approval.words, at: isoDateTime(now) });
      moved.push(w);
    }
  }
  const changed: string[] = [];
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
  for (const k of aliasNotes.keys) changed.push(k);
  if (approvals.length) appendRecords(project, 'approvals', approvals, changed);
  let sessionStart: string | null = null;
  try {
    sessionStart = sessionStartOf ? sessionStartOf(dir) : null;
  } catch {
    sessionStart = null; // no heartbeat: the clock starts as before
  }
  const kept = budgetBookkeeping(project, parsed, changed, now, { hadBudget, approved: approvals.find((a) => a.key === 'floorAt')?.userApproved ?? null, sessionStart });
  const notes = [...malformedNotes, ...aliasNotes.notes, ...kept.notes];
  for (const a of approvals.filter((x) => x.key === 'caps.lastRoundAt')) {
    notes.push(`the last critic round may start from ${fmtClock(a.value)} budget time (budget.caps.lastRoundAt; the default is ${fmtClock(a.default)}) with the user's approval ("${a.userApproved}"), recorded in budget.approvals`);
  }
  for (const w of moved.filter((x) => x.key === 'caps.criticRoundMinLeft')) {
    notes.push(`the last critic round may start from ${fmtClock(w.from)} budget time (budget.caps.criticRoundMinLeft=${w.value}; the derived window opens at ${fmtClock(w.windowAt)}) with the user's approval ("${approval.words}"), recorded in budget.approvals`);
  }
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
  // the quality floor (budget mode): checked on the project as it will be written, before anything is
  if (parsed.some(({ key }) => key.length === 1 && key[0] === 'stage') && !kept.startedNow) {
    let criticLast: CriticLast | null = null;
    try {
      criticLast = criticLastOf ? criticLastOf(dir, project) : null;
    } catch {
      criticLast = null; // an unreadable critic log counts as none logged
    }
    const held = stageGate(project, stageBefore, { now, criticLast });
    if (held) {
      if (approval.error) throw new Error(approval.error);
      // --force alone never sets it: only the user's own request does
      if (!approval.words) throw new Error(force ? `${held.message} (--force alone does not set it)` : held.message);
      notes.push(held.warning);
      appendRecords(project, 'forced', [{ stage: held.stage, atMin: held.atMin, reason: `user: ${approval.words}`, userApproved: approval.words }], changed);
    } else {
      const early = earlyFinishNote(project, stageBefore, { now, criticLast });
      if (early) notes.push(early);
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

/** Push records onto `budget.<key>` (forced, approvals), oldest dropped past 100. Mutates `project` and `changed`. */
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
 * The budget clock: a first `budget.hours` records `budget.startedAt` (budget.mts initialStart: init's time, or a later
 * session's start, or now); `stage=done` records `budget.doneAt` (the clock stops), and leaving done clears it and
 * leaves the minutes at done out of the clock (budget.pausedMinutes, plus a budget.pauses entry "idle after done"), so
 * time the owner spent away from a finished game is not build time. A budget that was already there without a start
 * (written by hand) starts at pixelriver init's time (`created`), never at this command's time. A `budget.floorAt` below the
 * default (set now, with `approved` words, or under hours changed now) gets a note. Mutates `project` and `changed`;
 * returns the notes to print and whether the clock started now (at this command's time).
 */
function budgetBookkeeping(project: ReturnType<typeof readProject>, parsed: Assignment[], changed: string[], now: Date, { hadBudget = false, approved = null, sessionStart = null }: { hadBudget?: boolean; approved?: string | null; sessionStart?: string | null } = {}) {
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
      const used = Math.max(0, Math.floor((now.getTime() - Date.parse(b.startedAt)) / 60000 - (Number(b.pausedMinutes) || 0)));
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
  if (parsed.some(({ key }) => key[0] === 'budget' && (key.length === 1 || key[1] === 'floorAt' || key[1] === 'hours'))) {
    const lowered = floorLoweredNote(project, { approved });
    if (lowered) notes.push(lowered);
  }
  return out;
}
