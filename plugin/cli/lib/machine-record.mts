// What this machine knows of a game project that no repository can bring with it: $PIXELRIVER_HOME/projects.json,
// keyed by the project folder's real path. It holds the user's confirmations of the pixelriver/project.json values that
// stand for their yes (CONSENT_KEYS: a hands-off build, keep-going, paid approval, each allowance, the workflow consent
// and size), written only by `pixelriver project set`, and whether `pixelriver init` made the project here (`madeHere`),
// which lets a finished game's learnings be harvested without asking. A cloned or copied project.json keeps those fields
// as the team's shared intent, but a value that grants something counts only when this record holds the same value for
// the same folder (grantedProject); otherwise every reader takes it as unset. A linked git worktree of a confirmed game is
// that game (mainFolder). It also holds what the owner picked (`picks`: a source for an aspect, what makes the pictures),
// which services/paid-words.mts reads. Card approvals live in the home for the same reason (services/cards.mts
// approvals.json). Only Node's own modules and the small home and file helpers, so the hooks can read it.
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from './dates.mts';
import { PROJECT_FILE } from './project-root.mts';
import { withFileLock, writeJsonAtomic } from './services/fsutil.mts';
import { homePaths, pixelriverHome } from './services/home.mts';

type Env = Record<string, string | undefined>;
/** Where the record is: `home` when given, else the home `env` names (services/home.mts pixelriverHome). */
export type RecordOpts = { env?: Env; home?: string };
/** `words`: the owner's own, as the command that recorded the value quoted them. */
type Confirmation = { value: unknown; at: string; words?: string };
type ProjectRecord = { path: string; at: string; madeHere: string | null; confirmed: Record<string, Confirmation>; picks: Record<string, Confirmation> };
type Store = { schema: number; projects: Record<string, ProjectRecord> };

const SCHEMA = 1;
/** The most projects the record keeps; the ones written longest ago go first (a dropped one asks again: it fails closed). */
const MAX_PROJECTS = 2000;

/**
 * The project.json keys whose values can stand for the user's yes. Each provider's `services.<id>.allowance` is one
 * besides (ALLOWANCE_RE).
 */
export const CONSENT_KEYS = Object.freeze(['handsOff', 'control', 'hooks.keepGoing', 'services.paid', 'orchestration.consent', 'orchestration.size']);
const ALLOWANCE_RE = /^services\.[^.]+\.allowance$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON with sorted keys, so two equal values compare equal however their keys were ordered. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (isObj(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** A budget allowance with a sum above zero: the one allowance that says yes to paying (`ask`, no mode, no sum or a mode PixelRiver does not know says none). */
const budgetWithSum = (v: unknown) => isObj(v) && v.mode === 'budget' && [v.usd, v.credits].some((n) => typeof n === 'number' && Number.isFinite(n) && n > 0);

/**
 * Whether a value of a consent key grants something by itself: a hands-off build, keep-going, paid calls approved, a
 * budget allowance with a sum, workflow consent words, the large workflow size. A value that grants nothing (false,
 * normal or close control, paid ask or free-only, any other allowance, the medium size) asks for no confirmation: it is
 * honoured as written.
 */
export function grants(key: string, value: unknown): boolean {
  if (key === 'handsOff' || key === 'hooks.keepGoing') return value === true;
  if (key === 'control') return value === 'hands-off';
  if (key === 'services.paid') return value === 'approved';
  if (key === 'orchestration.consent') return typeof value === 'string' && value.trim() !== '';
  if (key === 'orchestration.size') return value === 'large';
  if (ALLOWANCE_RE.test(key)) return budgetWithSum(value);
  return false;
}

/** Whether `key` is a consent key (CONSENT_KEYS, or a provider's allowance). */
export const isConsentKey = (key: string) => CONSENT_KEYS.includes(key) || ALLOWANCE_RE.test(key);

/** Whether assignments to `keys` (dotted) touch the consent key: they name it, a key inside it or an object that holds it. */
export const touchesConsent = (keys: readonly string[], consent: string) => keys.some((k) => consent === k || consent.startsWith(`${k}.`) || k.startsWith(`${consent}.`));

/** The consent keys a project.json sets, with their values (null leaves left out). */
export function consentValues(project: unknown): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (!isObj(project)) return out;
  for (const key of CONSENT_KEYS) {
    let at: unknown = project;
    for (const k of key.split('.')) at = isObj(at) && Object.hasOwn(at, k) ? at[k] : undefined;
    if (at !== undefined && at !== null) out.set(key, at);
  }
  const services = project.services;
  if (isObj(services)) {
    for (const [id, svc] of Object.entries(services)) {
      if (isObj(svc) && svc.allowance !== undefined && svc.allowance !== null && !id.includes('.')) out.set(`services.${id}.allowance`, svc.allowance);
    }
  }
  return out;
}

/**
 * The record's key for a project folder: its real path (links, junctions and 8.3 names resolved), compared without case
 * where file systems usually ignore it (Windows, macOS). Null when the folder cannot be resolved.
 */
export function projectKey(root: string): string | null {
  let real: string;
  try {
    real = realpathSync.native(path.resolve(root));
  } catch {
    return null;
  }
  return process.platform === 'win32' || process.platform === 'darwin' ? real.toLowerCase() : real;
}

/**
 * The same game in the repository's main work tree, where `root` is in a linked git worktree; else null (a game only the
 * worktree holds is its own). The repository has to list that worktree itself (its `gitdir` file names this one back): a
 * copy of a worktree's folder, or a `.git` file a project brought, is no worktree. Starts no git.
 */
export function mainFolder(root: string): string | null {
  try {
    const real = realpathSync.native(path.resolve(root));
    let top = real;
    while (!existsSync(path.join(top, '.git'))) {
      if (path.dirname(top) === top) return null;
      top = path.dirname(top);
    }
    const line = /^gitdir:[ \t]*(.+?)[ \t]*$/m.exec(readFileSync(path.join(top, '.git'), 'utf8')); // a folder throws: the main work tree itself
    if (!line) return null;
    const dir = path.resolve(top, line[1]);
    const back = path.resolve(dir, readFileSync(path.join(dir, 'gitdir'), 'utf8').trim());
    if (projectKey(path.dirname(back)) !== projectKey(top)) return null;
    const common = path.resolve(dir, readFileSync(path.join(dir, 'commondir'), 'utf8').trim());
    if (path.basename(common) !== '.git') return null;
    const main = path.join(path.dirname(common), path.relative(top, real));
    return existsSync(path.join(main, PROJECT_FILE)) ? main : null;
  } catch {
    return null; // no folder, no linked worktree, or one that does not read
  }
}

const fileOf = (opts: RecordOpts) => homePaths(opts.home ?? pixelriverHome(opts.env ?? process.env)).projectsFile;

/** The record's entries as read, or none when the file is missing, unreadable or not a record (nothing is confirmed then). */
function readStore(file: string): Store {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { schema: SCHEMA, projects: {} };
  }
  if (!isObj(parsed) || parsed.schema !== SCHEMA || !isObj(parsed.projects)) return { schema: SCHEMA, projects: {} };
  const projects: Record<string, ProjectRecord> = {};
  for (const [key, r] of Object.entries(parsed.projects)) {
    // a key is a folder's real path (projectKey): anything else is no entry
    if (!path.isAbsolute(key) || !isObj(r) || typeof r.path !== 'string') continue;
    const entries = (from: unknown, known: (k: string) => boolean): Record<string, Confirmation> => Object.fromEntries(Object.entries(isObj(from) ? from : {}).flatMap(([k, c]): Array<[string, Confirmation]> =>
      known(k) && isObj(c) && Object.hasOwn(c, 'value') && typeof c.at === 'string' ? [[k, { value: c.value, at: c.at, ...(typeof c.words === 'string' ? { words: c.words } : {}) }]] : []));
    projects[key] = { path: r.path, at: typeof r.at === 'string' ? r.at : '', madeHere: typeof r.madeHere === 'string' ? r.madeHere : null, confirmed: entries(r.confirmed, isConsentKey), picks: entries(r.picks, () => true) };
  }
  return { schema: SCHEMA, projects };
}

/** This folder's entry, or null. */
function readRecord(root: string, opts: RecordOpts): ProjectRecord | null {
  const key = projectKey(root);
  if (!key) return null;
  const store = readStore(fileOf(opts));
  return Object.hasOwn(store.projects, key) ? store.projects[key] : null;
}

/** What is recorded for this folder, and, in a linked git worktree, for the game in the main work tree (this folder's own entries win). */
function recordedFor(root: string, opts: RecordOpts, of: 'confirmed' | 'picks'): Record<string, Confirmation> {
  const main = mainFolder(root);
  return { ...(main ? readRecord(main, opts)?.[of] : {}), ...readRecord(root, opts)?.[of] };
}

/**
 * Whether this is a test run: PIXELRIVER_TEST=1 or node --test (NODE_TEST_CONTEXT), in `env` or in this process's own
 * environment (a handler a test calls in-process gets the test's scratch env, but runs in its process).
 */
export function underTest(env: Record<string, string | undefined> = process.env): boolean {
  return [env, process.env].some((e) => e.PIXELRIVER_TEST === '1' || Boolean(e.NODE_TEST_CONTEXT));
}

/**
 * Whether this run may write the record: always with `home` given; under a test run (PIXELRIVER_TEST=1, node --test)
 * only into a PIXELRIVER_HOME the test names, so a test never writes the real ~/.pixelriver (commands/project.mts atDone
 * keeps the same rule for the learnings).
 */
export function recordWritable(opts: RecordOpts = {}): boolean {
  if (opts.home) return true;
  const env = opts.env ?? process.env;
  return !underTest(env) || (typeof env.PIXELRIVER_HOME === 'string' && env.PIXELRIVER_HOME.trim() !== '');
}

/**
 * Change this folder's entry under the record's lock and write the record atomically. `change` edits the entry in place.
 * @returns false when the folder cannot be resolved or the run may not write the record (recordWritable)
 */
function updateRecord(root: string, opts: RecordOpts & { now?: Date }, change: (entry: ProjectRecord, at: string) => void): boolean {
  if (!recordWritable(opts)) return false;
  const key = projectKey(root);
  if (!key) return false;
  const real = realpathSync.native(path.resolve(root)); // projectKey resolved it a moment ago
  const file = fileOf(opts);
  const at = isoDateTime(opts.now ?? new Date());
  mkdirSync(path.dirname(file), { recursive: true }); // the lock file's folder
  // one writer at a time; a lock never had runs the change anyway (fsutil.mts withFileLock), and a write lost to a
  // racing one only makes a project ask again
  withFileLock(`${file}.lock`, () => {
    const store = readStore(file);
    const entry = Object.hasOwn(store.projects, key) ? store.projects[key] : { path: real, at, madeHere: null, confirmed: {}, picks: {} };
    entry.path = real;
    entry.at = at;
    change(entry, at);
    store.projects[key] = entry;
    const kept = Object.entries(store.projects).sort(([, a], [, b]) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, MAX_PROJECTS);
    writeJsonAtomic(file, { schema: SCHEMA, projects: Object.fromEntries(kept) }, { mode: 0o600 });
  });
  return true;
}

/**
 * Record the user's confirmation of the consent values `project` (as just written) holds at the keys `touched` selects,
 * for this folder: a key it sets is recorded with its value, a key it no longer sets is removed from the record.
 * `pixelriver project set` calls it for the keys its assignments name, so a value the user said yes to (or set back)
 * through that command, and only such a value, counts on this machine. `words`: the owner's own, kept with a yes.
 * @returns the keys recorded or removed, or null when nothing was written (recordWritable, or an unresolvable folder)
 */
export function recordConfirmations(root: string, project: unknown, touched: (key: string) => boolean, { words = null, ...opts }: RecordOpts & { now?: Date; words?: string | null } = {}): { recorded: string[]; removed: string[] } | null {
  const values = consentValues(project);
  const out = { recorded: [] as string[], removed: [] as string[] };
  const before = readRecord(root, opts);
  const keys = new Set([...values.keys(), ...Object.keys(before?.confirmed ?? {})].filter(touched));
  if (!keys.size) return out;
  const wrote = updateRecord(root, opts, (entry, at) => {
    for (const k of keys) {
      if (values.has(k)) {
        entry.confirmed[k] = { value: values.get(k), at, ...(words && grants(k, values.get(k)) ? { words } : {}) };
        out.recorded.push(k);
      } else if (Object.hasOwn(entry.confirmed, k)) {
        delete entry.confirmed[k];
        out.removed.push(k);
      }
    }
  });
  return wrote ? out : null;
}

/**
 * The consent keys `project` sets to a value that grants something (grants) that this machine has no confirmation of
 * for this folder: none recorded, or another value recorded. Every one of them when `root` is null.
 */
export function unconfirmedConsents(root: string | null, project: unknown, opts: RecordOpts = {}): string[] {
  const granting = [...consentValues(project)].filter(([k, v]) => grants(k, v));
  if (!granting.length) return [];
  const confirmed = root ? recordedFor(root, opts, 'confirmed') : {};
  return granting.filter(([k, v]) => !(Object.hasOwn(confirmed, k) && same(confirmed[k].value, v))).map(([k]) => k);
}

/** Record what the owner picked for this folder (services/paid-words.mts names the keys): their click in Home, or their words through a command. */
export function recordPick(root: string, key: string, value: unknown, opts: RecordOpts & { now?: Date } = {}): boolean {
  return updateRecord(root, opts, (entry, at) => {
    entry.picks[key] = { value, at };
  });
}

/** What the owner picked in this game on this machine, by recordPick's keys. */
export function picksHere(root: string, opts: RecordOpts = {}): Map<string, unknown> {
  return new Map(Object.entries(recordedFor(root, opts, 'picks')).map(([k, p]) => [k, p.value]));
}

/**
 * `project` as the user's yes on this machine stands, with the consent keys it set that this machine has not confirmed
 * (`unconfirmed`, unconfirmedConsents): a copy with those values taken out, so every reader takes them as unset; the
 * project itself when there is nothing to take out.
 */
export function grantedView<P extends Record<string, unknown>>(root: string | null, project: P, opts: RecordOpts = {}): { project: P; unconfirmed: string[] } {
  const unconfirmed = unconfirmedConsents(root, project, opts);
  if (!unconfirmed.length) return { project, unconfirmed };
  const copy = structuredClone(project);
  for (const key of unconfirmed) {
    const parts = key.split('.');
    let at: unknown = copy;
    for (const k of parts.slice(0, -1)) at = isObj(at) ? at[k] : undefined;
    if (isObj(at)) delete at[parts[parts.length - 1]];
  }
  return { project: copy, unconfirmed };
}

/**
 * The project as read from pixelriver/project.json, as the user's yes on this machine stands (grantedView): read it so
 * wherever a hands-off build, keep-going, paid approval, an allowance or the workflow consent decides anything. Null for
 * null.
 */
export function grantedProject<P extends Record<string, unknown>>(root: string | null, project: P | null, opts: RecordOpts = {}): P | null {
  return project ? grantedView(root, project, opts).project : null;
}

/** Record that `pixelriver init` made this project's project.json on this machine (its learnings are this user's). */
export function recordMadeHere(root: string, opts: RecordOpts & { now?: Date } = {}): boolean {
  return updateRecord(root, opts, (entry, at) => {
    entry.madeHere = at;
  });
}

/** Did `pixelriver init` make this project on this machine (recordMadeHere)? */
export function madeHere(root: string, opts: RecordOpts = {}): boolean {
  return Boolean(readRecord(root, opts)?.madeHere);
}

/** The current game is already on the machine record when a first-time creator opens Studio. */
export function madeAnotherGameHere(root: string, opts: RecordOpts = {}): boolean {
  const current = projectKey(root);
  return Object.entries(readStore(fileOf(opts)).projects).some(([key, entry]) => key !== current && entry.madeHere);
}

/**
 * The line that says which consents `project.json` names that this machine has not recorded, or null when there are
 * none: they grant nothing here until the user says yes and the agent records it.
 */
export function unconfirmedLine(keys: readonly string[]): string | null {
  if (!keys.length) return null;
  const shown = keys.slice(0, 5).join(', ') + (keys.length > 5 ? ` and ${keys.length - 5} more` : '');
  return `not confirmed on this machine: pixelriver/project.json names ${shown}, a yes a copied or cloned project can carry, so ${keys.length === 1 ? 'it grants' : 'they grant'} nothing here; ask the user, and record each yes with pixelriver project set <key>=<value> (a hands-off build, paid services or a budget: with --user-approved "<their words>")`;
}
