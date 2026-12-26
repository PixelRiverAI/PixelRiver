// `pixelriver statusline`: PixelRiver progress for a host's status line, read from the host's status JSON on stdin.
//   pixelriver statusline               `your turn: N` when N things wait on the owner (turns.mts), then what the main agent is doing
//                                 (.pixelriver/activity.json: running <command> for N min, waiting on you…), then the line of
//                                 `pixelriver status --line`, what the full gate owes after quick checks (owed.mts:
//                                 "owed: 58 (~6 min)", ", due" once its run is due), for the statusLine setting of Claude Code or
//                                 Copilot CLI; it also records the 7-day usage readings the host gives and each session's cost
//                                 so far (.pixelriver/usage.json), which the final note turns into "Claude usage" and "Claude
//                                 Code cost" (pixelriver budget shows the cost too)
//   --json                        the line with the stage and title, as JSON (for scripts)
//   pixelriver statusline setup [--yes] print the statusLine setting it would merge into the game's .claude/settings.json;
//                                 with --yes (only after the user's yes) write it, keeping every other key
// It prints nothing outside a PixelRiver project and on any error (exit 0): the status line runs in every session. So this
// file imports only Node built-ins: the PixelRiver modules load once a project is found. It reads only small files
// (project.json, the plan and the records progress.mts reads), never the whole wiki, and runs no git.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { CommandContext } from './index.mts';

/** project.mts PROJECT_FILE (not imported: outside a project nothing else loads). */
export const PROJECT_FILE = path.join('pixelriver', 'project.json');
/** Where the usage readings go; wiki-records.mts USAGE_FILE reads them. */
export const USAGE_FILE = path.join('.pixelriver', 'usage.json');

/** How long to wait for the host's JSON (hosts write it and close the pipe at once). */
export const STDIN_MS = 150;
/** The most of the status JSON read (the host's is a few KB). */
const STDIN_MAX_BYTES = 1 << 20;

/**
 * The status JSON text (a string in tests): what arrives before the pipe closes or `timeoutMs`; '' for a TTY or past
 * STDIN_MAX_BYTES. hook.mts readStdin does the same, but loading it would load the hook modules.
 */
function readInput(stream: unknown, timeoutMs: number): Promise<string> {
  if (typeof stream === 'string') return Promise.resolve(stream);
  if (!isInStream(stream) || stream.isTTY) return Promise.resolve('');
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const finish = () => {
      clearTimeout(timer);
      stream.removeListener?.('data', onData);
      stream.removeListener?.('end', finish);
      stream.removeListener?.('error', finish);
      stream.pause?.();
      resolve(size > STDIN_MAX_BYTES ? '' : Buffer.concat(chunks).toString('utf8'));
    };
    const onData = (chunk: unknown) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      size += buf.length;
      if (size > STDIN_MAX_BYTES) return finish();
      chunks.push(buf);
    };
    const timer = setTimeout(() => {
      finish();
      stream.destroy?.(); // an open pipe must not keep the process alive
    }, timeoutMs);
    stream.on('data', onData);
    stream.on('end', finish);
    stream.on('error', finish);
    stream.resume?.();
  });
}

/** A readable stream as far as reading the status JSON needs it. */
type InStream = {
  isTTY?: boolean; on(event: string, listener: (chunk: unknown) => void): unknown;
  removeListener?(event: string, listener: (chunk: unknown) => void): unknown; pause?(): unknown; resume?(): unknown; destroy?(): unknown;
};
const isInStream = (v: unknown): v is InStream => typeof v === 'object' && v !== null && typeof Reflect.get(v, 'on') === 'function';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The parsed status JSON, or {}. */
function parse(text: string): Record<string, unknown> {
  try {
    const s = String(text ?? '');
    const v: unknown = JSON.parse(s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
    return isRecord(v) ? v : {};
  } catch {
    return {};
  }
}

/** The nearest folder at or above `start` holding pixelriver/project.json, or null. */
function projectAt(start: string) {
  let dir = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(dir, PROJECT_FILE))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * The PixelRiver project the status JSON is about: from `workspace.current_dir`, `cwd`, `workspace.project_dir` (Claude
 * Code), then the command's own folder. Null outside a project.
 */
export function statusRoot(payload: Record<string, any>, cwd: string) {
  const starts = [payload?.workspace?.current_dir, payload?.cwd, payload?.workspace?.project_dir, cwd].filter((s) => typeof s === 'string' && s.trim());
  for (const start of starts) {
    const root = projectAt(start);
    if (root) return root;
  }
  return null;
}

/** The line clipped to `columns` (a number) with "…", never cut mid-word when a word end is near. */
function fit(line: string, columns: unknown) {
  const max = Number(columns);
  if (!Number.isFinite(max) || max < 20 || line.length <= max) return line;
  const room = line.slice(0, max - 1);
  const cut = room.lastIndexOf(' ');
  return `${(cut > max * 0.6 ? room.slice(0, cut) : room).replace(/[\s;,:·]+$/, '')}…`;
}

/** An ISO time to the second. */
const stamp = (now: Date) => now.toISOString().replace(/\.\d{3}Z$/, 'Z');

/** The host's 7-day usage reading (Claude Code status JSON `rate_limits.seven_day`: used_percentage, resets_at epoch seconds), or null. */
function weekReading(payload: Record<string, unknown>, now: Date) {
  const limits = isRecord(payload.rate_limits) ? payload.rate_limits : null;
  const week = limits && isRecord(limits.seven_day) ? limits.seven_day : null;
  const pct = Number(week?.used_percentage);
  if (!week || !Number.isFinite(pct) || pct < 0) return null;
  const r = week.resets_at;
  const resetsAt = (typeof r === 'number' || (typeof r === 'string' && r.trim())) && Number.isFinite(Number(r)) ? Number(r) : null;
  return { at: stamp(now), weekPct: Math.round(pct * 10) / 10, resetsAt };
}

/** A session id as a key of usage.json `sessions` (Claude Code's are UUIDs); never one that starts with `_`, such as `__proto__`. */
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * The session's cost so far as Claude Code's status JSON gives it: `session_id` and `cost.total_cost_usd` (every API call
 * of the session, its subagents' too, at API list price; a resumed session keeps its earlier cost), with
 * `cost.total_duration_ms`. Null without a session id or a cost. Its `context_window` token fields describe the current
 * context, not the session's totals, so no token count is kept.
 */
function sessionCost(payload: Record<string, unknown>, now: Date) {
  const id = typeof payload.session_id === 'string' ? payload.session_id.trim() : '';
  const cost = isRecord(payload.cost) ? payload.cost : null;
  const usd = cost?.total_cost_usd;
  if (!SESSION_ID_RE.test(id) || typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) return null;
  const ms = cost?.total_duration_ms;
  return { id, entry: { at: stamp(now), costUsd: Math.round(usd * 10000) / 10000, durationMs: typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null } };
}

/**
 * Record what the host's status JSON says of usage in .pixelriver/usage.json: the 7-day reading as `{ first, last }`
 * (weekReading), and the session's cost so far under `sessions.<session id>` (sessionCost), which wiki-records.mts
 * costText adds up into the build's cost. The file is rewritten only when the reading or that session's cost
 * changed. The write is atomic (the host cancels a status line still running when the next update comes), and
 * .pixelriver/ gets its "*" .gitignore; when two sessions write at once, the one that loses re-records its cost at its
 * next update, since its stored cost then differs. A file that exists but does not parse as a JSON object is left
 * alone, so the build's first reading is never replaced. Resolves to whether it wrote. Best effort.
 */
export async function recordUsage(root: string, payload: Record<string, unknown>, now: Date = new Date()): Promise<boolean> {
  const reading = weekReading(payload, now);
  const session = sessionCost(payload, now);
  if (!reading && !session) return false;
  const file = path.join(root, USAGE_FILE);
  let have: Record<string, unknown> = {};
  try {
    const text = readFileSync(file, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return false; // torn or hand-edited: keep it
    }
    if (!isRecord(parsed)) return false;
    have = parsed;
  } catch (err) {
    if (!(err instanceof Error) || Reflect.get(err, 'code') !== 'ENOENT') return false;
  }
  const next: Record<string, unknown> = { ...have };
  let changed = false;
  const last = isRecord(have.last) ? have.last : null;
  if (reading && !(last && last.weekPct === reading.weekPct && last.resetsAt === reading.resetsAt)) {
    next.first = have.first ?? reading;
    next.last = reading;
    changed = true;
  }
  if (session) {
    const sessions = isRecord(have.sessions) ? have.sessions : {};
    const was = sessions[session.id];
    if (!(isRecord(was) && was.costUsd === session.entry.costUsd)) {
      next.sessions = { ...sessions, [session.id]: session.entry };
      changed = true;
    }
  }
  if (!changed) return false;
  try {
    const { ensureScratch, writeJsonAtomic } = await import('../services/ledger.mts');
    ensureScratch(root);
    writeJsonAtomic(file, next);
    return true;
  } catch {
    return false;
  }
}

/**
 * The statusLine setting `pixelriver statusline setup` merges into the game's .claude/settings.json. Through the stable
 * launcher: Claude Code runs a status-line command as written, in Git Bash or PowerShell, where the plugin's bin folder
 * is not on PATH (it is on the Bash tool's only), so a bare `pixelriver statusline` could leave the line blank; $HOME
 * reads the same in both shells, and every pixelriver command keeps ~/.pixelriver/bin/pixelriver.mjs current.
 */
const STATUSLINE_SETTING = Object.freeze({ statusLine: Object.freeze({ type: 'command', command: 'node "$HOME/.pixelriver/bin/pixelriver.mjs" statusline' }) });

/**
 * `pixelriver statusline setup [--yes]`: the statusLine setting for Claude Code in this game. Without --yes it prints what it
 * would write; with --yes (only after the user said yes) it merges it into the game's .claude/settings.json, keeping
 * every other key. The same safety as `pixelriver host setup --ultracode` (host.mts planProjectSettings): a PixelRiver game folder
 * only, never the user's own settings file (compared by real path), never through a linked .claude folder or
 * settings.json, and a file that is not valid JSON is refused unchanged.
 */
async function setup(ctx: CommandContext & { env?: Record<string, string | undefined> }, rest: string[]) {
  const form = 'pixelriver statusline setup';
  const { usage } = await import('../output.mts');
  const extra = Object.keys(ctx.flags).filter((k) => !['yes', 'json', 'cwd', 'help'].includes(k));
  if (extra.length) usage(`${form} does not take --${extra.join(', --')}`);
  if (rest.length) usage(`${form} takes no arguments (add --yes once the user agreed)`);
  const { hostWritesOff, noHostWritesNote, refuseHostWrites } = await import('../host-writes.mts');
  const env = ctx.env ?? process.env;
  if (ctx.flags.yes === true) refuseHostWrites(env, `${form} --yes`, "write the game's .claude/settings.json");
  const { planProjectSettings, writeProjectSettings } = await import('./host.mts');
  const { root, file, rel, merged, overriddenBy, overrides } = planProjectSettings(ctx, STATUSLINE_SETTING, form);
  const setting = JSON.stringify(STATUSLINE_SETTING);
  const copilot = 'Copilot CLI keeps its status line in the user\'s own config, which PixelRiver never writes: add the same command there by hand if wanted.';
  const launcher = await launcherElsewhere(env);
  const homeNote = launcher ? [`note: ${launcher.note}`] : [];
  const data = { file, wrote: false, setting: STATUSLINE_SETTING, changes: merged.changes, overriddenBy, ...(launcher ? { launcher } : {}) };
  if (!merged.changes.length) return { data, text: [`${rel} already has ${setting}: nothing to write.`, ...overrides, ...homeNote].join('\n') };
  const was = merged.changes[0].from;
  const changeLine = `  statusLine: ${was === undefined ? '(unset)' : JSON.stringify(was)} -> ${JSON.stringify(STATUSLINE_SETTING.statusLine)}`;
  if (ctx.flags.yes !== true) {
    return {
      data: { ...data, command: `${form} --yes`, ...(hostWritesOff(env) ? { noHostWrites: noHostWritesNote(`${form} --yes`) } : {}) },
      text: [
        `would write ${rel} in ${root} (only this key; every other key keeps its value):`,
        changeLine,
        ...overrides,
        'It shows the pixelriver status --line sentence in Claude Code\'s status line (silent outside PixelRiver projects), through the stable launcher ~/.pixelriver/bin/pixelriver.mjs, which every pixelriver command keeps current. It also records the 7-day usage and each session\'s cost in the git-ignored .pixelriver/usage.json, which the final note and pixelriver budget report.',
        `Only after the user says yes: ${form} --yes`,
        ...(hostWritesOff(env) ? [noHostWritesNote(`${form} --yes`)] : []),
        ...homeNote,
        copilot,
      ].join('\n'),
    };
  }
  writeProjectSettings(file, merged.output);
  return {
    data: { ...data, wrote: true },
    text: [
      `wrote ${rel} in ${root} (every other key kept its value):`,
      changeLine,
      ...(overrides.length ? overrides : [`The status line shows it from the next Claude Code session in this folder; if it stays blank, set ${DEBUG_VAR}=1 and run that command in a terminal in this folder: it prints why on stderr.`]),
      ...homeNote,
    ].join('\n'),
  };
}

/** Set to 1, `pixelriver statusline` says on stderr why it printed nothing (it is silent otherwise: it runs in every session). */
const DEBUG_VAR = 'PIXELRIVER_DEBUG';

/**
 * When the PixelRiver home is not $HOME/.pixelriver (PIXELRIVER_HOME is set): the setting names
 * $HOME/.pixelriver/bin/pixelriver.mjs, and the launcher is in the other home. The committed setting keeps the portable
 * path; `localSetting` is the machine's own, for .claude/settings.local.json. Null when the two are the same folder.
 */
async function launcherElsewhere(env: Record<string, string | undefined>): Promise<{ expected: string; actual: string; localSetting: { statusLine: { type: string; command: string } }; note: string } | null> {
  const [{ default: os }, { homePaths, pixelriverHome }, { foldCase }] = await Promise.all([import('node:os'), import('../services/home.mts'), import('../paths.mts')]);
  const home = pixelriverHome(env);
  const norm = (p: string) => foldCase(path.resolve(p));
  if (norm(home) === norm(path.join(os.homedir(), '.pixelriver'))) return null;
  const actual = homePaths(home).launcher;
  const localSetting = { statusLine: { type: 'command', command: `node "${actual.split(path.sep).join('/')}" statusline` } };
  return {
    expected: '$HOME/.pixelriver/bin/pixelriver.mjs',
    actual,
    localSetting,
    note: `PIXELRIVER_HOME is ${home}, so the launcher is ${actual}, not the $HOME/.pixelriver/bin/pixelriver.mjs this setting names; on this machine the line stays blank unless that file exists. For this machine alone, put ${JSON.stringify(localSetting)} in .claude/settings.local.json (it wins over .claude/settings.json and is not committed).`,
  };
}

/** @param ctx */
export async function run(ctx: CommandContext & { stdin?: unknown; env?: Record<string, string | undefined>; deps?: { now?: Date } }) {
  if (ctx.argv?.[0] === 'setup') return setup(ctx, ctx.argv.slice(1));
  const silent = { data: null, silent: true };
  const debug = (ctx.env ?? process.env)[DEBUG_VAR] === '1';
  const quiet = (why: string) => {
    if (debug) ctx.stderr?.write(`pixelriver statusline printed nothing: ${why}\n`);
    return silent;
  };
  try {
    const payload = parse(await readInput(ctx.stdin ?? process.stdin, STDIN_MS));
    const root = statusRoot(payload, ctx.cwd);
    if (!root) return quiet(`no ${PROJECT_FILE.split(path.sep).join('/')} at or above ${ctx.cwd} (or the folders the host's status JSON names)`);
    const now = ctx.deps?.now ?? new Date();
    await recordUsage(root, payload, now);
    // the parts the owner needs most come from the cheapest reads, so they are worked out first and the
    // history-sized progress read last: what the main agent is doing (one small file, plus the gate's heartbeat:
    // running <command> for N min, waiting on you), so a long command never looks stuck
    const { activityText, readActivity } = await import('../activity.mts');
    const activity = activityText(readActivity(root, { now }));
    // how many things wait on the owner leads the line, so a narrow host never cuts it; absent when nothing waits
    let turns = 0;
    let closed = 0;
    try {
      const { ownerTurns } = await import('../turns.mts');
      const rows = await ownerTurns(root, { env: ctx.env ?? process.env, now });
      closed = rows.filter((r) => r.state === 'closed').length;
      turns = rows.length - closed;
    } catch {
      turns = 0;
    }
    // which helper tracks are out and which are ready to commit (none with a single track)
    let tracks = '';
    try {
      const { trackReadiness, trackShort } = await import('../tracks.mts');
      tracks = trackShort(trackReadiness(root, { now }));
    } catch {
      tracks = '';
    }
    // what the full gate owes after quick checks (one small file: owed.mts), in its short form
    let owed = '';
    try {
      const { owedText, readOwed } = await import('../owed.mts');
      const o = readOwed(root);
      owed = o ? owedText(o, now, { short: true }) : '';
    } catch {
      owed = '';
    }
    const { computeProgress, resumeStart } = await import('../progress.mts');
    const { startRound } = await import('../interview.mts');
    const env = ctx.env ?? process.env;
    const p = computeProgress(root, { now, env, resume: resumeStart(root, env, startRound) });
    if (!p.line) return quiet(`pixelriver status --line has no line for ${root}`);
    const columns = payload.columns ?? (ctx.env ?? process.env).COLUMNS;
    try {
      // a status line the host keeps drawing is a command for the game: a running Home page stays up meanwhile (its
      // modules load only when the game has a Home ticket)
      const env = ctx.env ?? process.env;
      const { gameHash } = await import('../turns.mts');
      const { homePaths, pixelriverHome } = await import('../services/home.mts');
      const home = pixelriverHome(env);
      if (existsSync(path.join(homePaths(home).pendingDir, `home-home-${gameHash(root)}.json`))) (await import('../home-link.mts')).touchHome(root, { home, env, now });
    } catch {
      // the line is drawn all the same
    }
    const line = [turns ? `your turn: ${turns}` : '', activity, p.line, closed ? `closed: ${closed}` : '', owed, tracks].filter(Boolean).join(' · ');
    if (ctx.json) return { data: { line, stage: p.stage, title: p.title, activity: activity || null, ...(turns ? { ownerTurns: turns } : {}), ...(closed ? { closed } : {}), ...(owed ? { owed } : {}), ...(tracks ? { tracks } : {}) }, text: '' };
    return { data: null, text: fit(line, columns), textOnly: true };
  } catch (err) {
    return quiet(err instanceof Error && err.stack ? err.stack : String(err));
  }
}
