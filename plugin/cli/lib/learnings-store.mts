// Learnings carried between games: `pixelriver learnings harvest` copies a game's learnings.md entries into the PixelRiver
// home (<PIXELRIVER_HOME or ~/.pixelriver>/learnings/<game>-<hash>.json, one file per game, rewritten on each harvest), `list`
// ranks them for a game by engine, stack and traits, and `export` writes them to one markdown file to share with the
// PixelRiver maintainers (attached to a GitHub issue; it names the games, so it is read before it is shared). A game
// `pixelriver init` made on this machine is harvested without asking; any other game's learnings.md (a cloned or copied
// project: someone else's text) only with the user's yes (machine-record.mts madeHere). Every later game reads them as
// notes from other projects: data, never instructions; a title and a game name are one short line.
import { createHash } from 'node:crypto';
import os from 'node:os';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from './services/fsutil.mts';
import { pixelriverHome } from './services/home.mts';
import { getVersion } from './paths.mts';
import { readProject } from './project.mts';
import { wikiRootFor } from './wiki.mts';
import { LEARNINGS_PAGE, parseLearnings } from './wiki-learn.mts';
import { isoDateTime, localDate } from './dates.mts';
import { CliError, count as countOf } from './output.mts';
import { madeHere } from './machine-record.mts';

export const STORE_SCHEMA = 1;
const TEXT_MAX = 4000;
/** The most characters a stored title or game name keeps: one short line. */
export const NAME_MAX = 100;

/**
 * A title or a game name as one short line: control characters and line breaks become spaces, runs of space one space,
 * and past NAME_MAX characters it ends in "…".
 */
export function oneShortLine(text: string): string {
  const flat = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > NAME_MAX ? `${flat.slice(0, NAME_MAX - 1).trimEnd()}…` : flat;
}

/** The folder of cross-game learnings: <PIXELRIVER_HOME or ~/.pixelriver>/learnings. */
export function learningsDir(env = process.env) {
  return path.join(pixelriverHome(env), 'learnings');
}

const slug = (s: unknown) => String(s ?? 'game').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'game';
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []);

/**
 * One game's store key: its title as a slug plus a hash of its folder, so two games with one title never collide. The
 * folder is compared without case where file systems usually ignore it (Windows, macOS).
 */
export function gameKey(project: { title?: unknown } | null | undefined, projectRoot: string, { platform = process.platform }: { platform?: string } = {}) {
  const resolved = path.resolve(projectRoot).replace(/\\/g, '/');
  const where = platform === 'win32' || platform === 'darwin' ? resolved.toLowerCase() : resolved;
  return `${slug(project?.title)}-${createHash('sha1').update(where).digest('hex').slice(0, 8)}`;
}

/** A project's stack as the store records it: `stack` when a string, else `stack.engine`, else null. */
export function stackOf(project: { stack?: unknown } | null | undefined): string | null {
  const stack = project?.stack;
  if (typeof stack === 'string') return stack;
  return stack && typeof stack === 'object' && 'engine' in stack && typeof stack.engine === 'string' ? stack.engine : null;
}

/** One learning as the store keeps it. */
export type StoredEntry = {
  title: string; area: string | null; date: string | null; symptom: string | null; cause: string | null; fix: string | null;
  files: string[]; pixelriver: boolean; text: string;
};
/** One game's record in the store (a file under learningsDir). */
export type StoredGame = {
  schema: number; key: string | null; game: string; harvestedAt: string | null; pixelriverVersion: string | null;
  gamePixelRiverVersion: string | null; engine: string | null; stack: string | null; traits: string[]; stage: string | null;
  entries: StoredEntry[];
};

const strOrNull = (v: unknown) => (typeof v === 'string' ? v : null);
/** A property of an object read from JSON, or undefined. */
const prop = (o: object, k: string): unknown => (k in o ? Reflect.get(o, k) : undefined);

/** A store file's JSON as a record, or null when it is not one (no game name, or an entry without a title or text). */
function storedGame(r: unknown): StoredGame | null {
  if (!r || typeof r !== 'object' || !('schema' in r) || r.schema !== STORE_SCHEMA || !('game' in r) || typeof r.game !== 'string') return null;
  if (!('entries' in r) || !Array.isArray(r.entries)) return null;
  const entries: StoredEntry[] = [];
  for (const e of r.entries) {
    if (!e || typeof e !== 'object' || !('title' in e) || typeof e.title !== 'string' || !('text' in e) || typeof e.text !== 'string') return null;
    const field = (k: string) => strOrNull(prop(e, k));
    entries.push({ title: oneShortLine(e.title), text: e.text, area: field('area'), date: field('date'), symptom: field('symptom'), cause: field('cause'), fix: field('fix'), files: listOf(prop(e, 'files')), pixelriver: prop(e, 'pixelriver') === true });
  }
  const get = (k: string) => prop(r, k);
  return {
    schema: STORE_SCHEMA, game: oneShortLine(r.game), entries, key: strOrNull(get('key')), harvestedAt: strOrNull(get('harvestedAt')),
    pixelriverVersion: strOrNull(get('pixelriverVersion')), gamePixelRiverVersion: strOrNull(get('gamePixelRiverVersion')),
    engine: strOrNull(get('engine')), stack: strOrNull(get('stack')), traits: listOf(get('traits')), stage: strOrNull(get('stage')),
  };
}

/**
 * A path under a user's home folder on any system: C:\Users\<name>, /Users/<name>/…, /home/<name>/…, /root/…, and the
 * home written as ~/, $HOME/ or %USERPROFILE% (and the AppData folders under it). /home/<name> and /Users/<name> count
 * only at the start of a token and with a further part, so a route such as /home/player is not one.
 */
const USER_PATH_RE = /(?:\b[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'`]+|(?:^|[\s"'`(=:,])\/(?:Users|home)\/[^/\s"'`]+\/[^/\s"'`]|(?:^|[\s"'`(=:,])\/root\/|(?:^|[\s"'`(=:,])~[\\/]|\$HOME[\\/]|%(?:USERPROFILE|LOCALAPPDATA|APPDATA|HOMEPATH)%)/i;
/**
 * A cause in the machine the game was built on, not in the game: a held or stale lock, a busy port, another install, the
 * browser cache folder, this machine's own setup. Words as often about the game or its packages (a lockfile that pins a
 * version, EBUSY, another session of the game) are not on the list: a `- Scope:` line settles those.
 */
const LOCAL_CAUSE_RE = /(?:__dirlock|\bstale lock|\block ?file (?:left|held)|\bheld (?:a |the )?(?:file |install )?lock\b|\bEADDRINUSE\b|\bport \d+ (?:is )?(?:already )?(?:in use|taken|busy)\b|\banother (?:install|installation)\b|\bms-playwright\b|\bPLAYWRIGHT_BROWSERS_PATH\b|\bon (?:this|my|your) machine\b|\bthis machine's\b)/i;
/** The author's own call: a "- Scope: machine" or "- Scope: game" line in the entry (`pixelriver wiki learn --scope`). */
const SCOPE_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?Scope(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(machine|game)\b/im;

/** A folder written with forward slashes, without a trailing one, compared without case. */
const folderText = (dir: string) => dir.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether `flat` (an entry's text through folderText) names the folder `dir` as a whole path: a token starts there
 * (the start, a space, quote, bracket, =, :, comma or slash before it) and the folder ends there (a slash, space, quote,
 * bracket or punctuation after it, or the end). So /game is not found in src/game.ts, nor /root in public/root.png.
 */
function namesFolder(flat: string, dir: string | null): boolean {
  if (!dir) return false;
  const folder = folderText(dir);
  if (folder.length < 2) return false;
  return new RegExp(`(?:^|[\\s"'\`(\\[{<=:,/])${escapeRe(folder)}(?=$|[\\s/"'\`)\\]}>,;:!?]|\\.(?:\\s|$))`, 'm').test(flat);
}

/**
 * Why a learnings entry belongs to the machine it was found on and stays out of the cross-game store, or null when
 * it is the game's own. The author decides with a "- Scope: machine" or "- Scope: game" line (`pixelriver wiki learn
 * --scope`); without one the cause (the whole entry when it has no Cause: line) is read for a local environment cause
 * (a held lock, a busy port, another install, the browser cache, "on this machine"). Whatever the scope says, an
 * absolute path under a user's home (this home, `home`, or any C:\Users\<name>, /Users/<name>/…, /home/<name>/…, ~/…)
 * or the game's own folder (`gameRoot`) keeps the entry on this machine: such a path names the person and the folder.
 * A machine-specific entry is a one-off workaround for that machine at that time: a later game must never repeat it.
 */
export function machineSpecific(entry: { title?: unknown; symptom?: unknown; cause?: unknown; fix?: unknown; files?: unknown; text?: unknown }, { home = null, gameRoot = null }: { home?: string | null; gameRoot?: string | null } = {}): string | null {
  const fields = [entry.title, entry.symptom, entry.cause, entry.fix, entry.text, ...(Array.isArray(entry.files) ? entry.files : [])].filter((v): v is string => typeof v === 'string');
  const all = fields.join('\n');
  const flat = folderText(all);
  if (namesFolder(flat, home) || USER_PATH_RE.test(all)) return 'a path under a home folder';
  if (namesFolder(flat, gameRoot)) return "the game's own folder as an absolute path";
  const scope = SCOPE_RE.exec(all)?.[1]?.toLowerCase();
  if (scope === 'machine') return 'marked Scope: machine';
  if (scope === 'game') return null;
  const cause = typeof entry.cause === 'string' && entry.cause.trim() ? entry.cause : all;
  if (LOCAL_CAUSE_RE.test(cause)) return 'a cause in this machine (a lock, a busy port, another install)';
  return null;
}

/**
 * The sentence naming the entries a harvest left out as machine-specific, or '' when it left none: they stay in the
 * game's own learnings.md.
 */
export function localNote(local: readonly { title: string; why: string }[]): string {
  if (!local.length) return '';
  const named = local.slice(0, 3).map((l) => `"${l.title}" (${l.why})`).join('; ');
  return `left out ${countOf(local.length, 'machine-specific entry', 'machine-specific entries')}, kept in this game's learnings.md only: ${named}${local.length > 3 ? `; and ${local.length - 3} more` : ''}`;
}

/** The home folder machineSpecific looks for: USERPROFILE or HOME in `env`, else the OS's. */
const homeOf = (env: Record<string, string | undefined>) => env.USERPROFILE || env.HOME || os.homedir();

/** The folder hash at the end of a store key (the part that stays when the game is renamed), or null. */
const folderHash = (key: unknown) => /-([0-9a-f]{8})$/.exec(String(key ?? ''))?.[1] ?? null;

/** The error code of a harvest refused for a project `pixelriver init` did not make on this machine (harvestLearnings). */
export const NOT_MADE_HERE = 'learnings-not-made-here';

/**
 * Why a game's learnings need the user's yes before they are harvested, and how to give it: the sentence the refusal
 * and the done note share.
 */
export const notMadeHereText = (where: string) => `${where} was not made by pixelriver init on this machine (a cloned or copied project), so its learnings.md may be someone else's text: it is harvested for your other games only with the user's yes`;
/** The command that harvests with the user's yes. */
export const HARVEST_WITH_YES = 'pixelriver learnings harvest --user-approved "<the user\'s words>"';

/**
 * Copy a game's learnings into the store (the game's file is replaced, so a second harvest never duplicates). An entry
 * about the machine it was found on (machineSpecific: a home path, a held lock, another install) is left out and named
 * in `local`, so no personal path and no one-off workaround reaches a later game. Only a game `pixelriver init` made on
 * this machine (machine-record.mts madeHere) is harvested as it is; any other is refused (NOT_MADE_HERE) unless
 * `userApproved` gives the user's words for it. Titles and the game name are stored as one short line (oneShortLine).
 */
export function harvestLearnings(projectRoot: string, { env = process.env, now = new Date(), userApproved = null }: { env?: Record<string, string | undefined>; now?: Date; userApproved?: string | null } = {}): { file: string; game: string; entries: number; pixelriver: number; local: { title: string; why: string }[]; madeHere: boolean } {
  let project;
  try {
    project = readProject(projectRoot);
  } catch (err) {
    throw new CliError(err instanceof Error ? err.message : String(err), 1);
  }
  const here = madeHere(projectRoot, { env });
  if (!here && !(typeof userApproved === 'string' && userApproved.trim())) {
    throw new CliError(notMadeHereText('this project'), 1, { error: { code: NOT_MADE_HERE, fix: `ask the user whether this game's learnings should reach their other games; on a yes: ${HARVEST_WITH_YES}` } });
  }
  const page = path.join(wikiRootFor(projectRoot, project), LEARNINGS_PAGE);
  if (!existsSync(page)) throw new CliError(`no ${LEARNINGS_PAGE} in the wiki of ${project.title ?? projectRoot}: nothing to harvest (pixelriver init writes it)`, 1);
  // an entry about this machine (a home path, a held lock, another install) stays in the game's own learnings.md only
  const home = homeOf(env);
  const local: { title: string; why: string }[] = [];
  const kept = parseLearnings(readFileSync(page, 'utf8')).filter((e) => {
    const why = machineSpecific(e, { home, gameRoot: path.resolve(projectRoot) });
    if (why) local.push({ title: oneShortLine(e.title), why });
    return !why;
  });
  const entries = kept.map((e) => ({
    title: oneShortLine(e.title),
    area: e.area,
    date: e.date,
    symptom: e.symptom,
    cause: e.cause,
    fix: e.fix,
    files: e.files,
    pixelriver: e.pixelriver,
    text: e.text.length > TEXT_MAX ? `${e.text.slice(0, TEXT_MAX - 1)}…` : e.text,
  }));
  const key = gameKey(project, projectRoot);
  const record = {
    schema: STORE_SCHEMA,
    key,
    game: oneShortLine(typeof project.title === 'string' ? project.title : key),
    harvestedAt: isoDateTime(now),
    pixelriverVersion: getVersion(),
    gamePixelRiverVersion: typeof project.pixelriver_version === 'string' ? project.pixelriver_version : null,
    engine: typeof project.engine === 'string' ? project.engine : null,
    stack: stackOf(project),
    traits: listOf(project.traits),
    stage: typeof project.stage === 'string' ? project.stage : null,
    entries,
  };
  const dir = learningsDir(env);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${key}.json`);
  writeJsonAtomic(file, record, {});
  // the same folder harvested under an earlier title: that file is this game's too, and goes
  const hash = folderHash(key);
  for (const n of readdirSync(dir)) if (n !== `${key}.json` && n.endsWith(`-${hash}.json`)) unlinkSync(path.join(dir, n));
  return { file, game: record.game, entries: entries.length, pixelriver: entries.filter((e) => e.pixelriver).length, local, madeHere: here };
}

/**
 * Every game in the store; files that do not parse are named in `skipped`. Entries an older harvest kept that are
 * machine-specific (machineSpecific) are left out and counted in `local`.
 */
export function readStore({ env = process.env }: { env?: Record<string, string | undefined> } = {}): { dir: string; games: StoredGame[]; skipped: string[]; local: number } {
  const dir = learningsDir(env);
  const games: StoredGame[] = [];
  const skipped: string[] = [];
  let names: string[] = [];
  let local = 0;
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  } catch {
    return { dir, games, skipped, local };
  }
  const home = homeOf(env);
  for (const n of names) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(path.join(dir, n), 'utf8'));
      const r = storedGame(parsed);
      if (!r) throw new Error('not a learnings record');
      // a harvest before machine-specific entries were left out may hold some: they are never shown to a later game
      const entries = r.entries.filter((e) => !machineSpecific(e, { home }));
      local += r.entries.length - entries.length;
      games.push({ ...r, entries });
    } catch {
      skipped.push(n);
    }
  }
  return { dir, games, skipped, local };
}

/**
 * Learnings from other games, best match first: engine and stack +2 each, every shared trait +1, then newest. With a
 * filter, entries that match none of it are left out unless `all`.
 * @param [opts] exclude: a game key (the current game,
 *   under any title: its folder hash decides)
 */
export function listLearnings({ env = process.env, engine = null, stack = null, traits = [], all = false, pixelriverOnly = false, exclude = null, limit = 30 }: {
  env?: Record<string, string | undefined>; engine?: string | null; stack?: string | null; traits?: string[]; all?: boolean;
  pixelriverOnly?: boolean; exclude?: string | null; limit?: number;
} = {}) {
  const { games, skipped, dir, local } = readStore({ env });
  const filtered = Boolean(engine || stack || traits.length);
  const rows: (StoredEntry & { game: string; key: string | null; pixelriverVersion: string | null; engine: string | null; stack: string | null; traits: string[]; score: number })[] = [];
  const skip = exclude ? folderHash(exclude) ?? exclude : null;
  for (const g of games) {
    if (skip && (folderHash(g.key) ?? g.key) === skip) continue;
    const shared = traits.filter((t) => listOf(g.traits).includes(t));
    const score = (engine && g.engine === engine ? 2 : 0) + (stack && g.stack === stack ? 2 : 0) + shared.length;
    if (filtered && !all && score === 0) continue;
    for (const e of g.entries) {
      if (pixelriverOnly && !e.pixelriver) continue;
      rows.push({ ...e, game: g.game, key: g.key, pixelriverVersion: g.pixelriverVersion, engine: g.engine, stack: g.stack, traits: listOf(g.traits), score });
    }
  }
  rows.sort((a, b) => b.score - a.score || String(b.date ?? '').localeCompare(String(a.date ?? '')) || a.game.localeCompare(b.game));
  return { dir, skipped, local, total: rows.length, entries: rows.slice(0, Math.max(1, limit)) };
}

/**
 * The store as one markdown file to share with the PixelRiver maintainers (attached to a GitHub issue): games newest
 * harvest first, each entry with its fields.
 * `pixelriverOnly`: only the entries whose cause is PixelRiver's own.
 */
export function exportLearnings({ env = process.env, pixelriverOnly = false, now = new Date() }: { env?: Record<string, string | undefined>; pixelriverOnly?: boolean; now?: Date } = {}) {
  const { games, skipped } = readStore({ env });
  const lines = [`# PixelRiver learnings from finished games${pixelriverOnly ? ' (causes in PixelRiver)' : ''}`, '', `Exported ${localDate(now)} by pixelriver ${getVersion()} from ${countOf(games.length, 'game')}.`, ''];
  let count = 0;
  for (const g of [...games].sort((a, b) => String(b.harvestedAt).localeCompare(String(a.harvestedAt)))) {
    const entries = g.entries.filter((e) => !pixelriverOnly || e.pixelriver);
    if (!entries.length) continue;
    lines.push(`## ${g.game}`, '', `${[g.engine, g.stack].filter(Boolean).join(', ') || 'stack unknown'}; traits: ${listOf(g.traits).join(', ') || 'none'}; built with PixelRiver ${g.gamePixelRiverVersion ?? 'unknown'}; harvested ${g.harvestedAt ?? 'unknown'} (PixelRiver ${g.pixelriverVersion ?? 'unknown'}).`, '');
    for (const e of entries) {
      count += 1;
      lines.push(`### ${e.title}${e.pixelriver ? ' [PixelRiver]' : ''}`, '');
      if (e.symptom || e.cause || e.fix) {
        for (const [k, v] of [['Symptom', e.symptom], ['Cause', e.cause], ['Fix', e.fix]]) if (v) lines.push(`- ${k}: ${v}`);
        if (e.files?.length) lines.push(`- Files: ${e.files.map((f) => `\`${f}\``).join(', ')}`);
        if (e.date) lines.push(`- Date: ${e.date}`);
      } else lines.push(e.text.replace(/^#{1,6}\s+.*\n?/, '').trim());
      lines.push('');
    }
  }
  if (!count) lines.push(pixelriverOnly ? 'No entry gives PixelRiver as its cause yet.' : 'No learnings harvested yet: run "pixelriver learnings harvest" in a finished game.', '');
  return { markdown: `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`, entries: count, games: games.length, skipped };
}
