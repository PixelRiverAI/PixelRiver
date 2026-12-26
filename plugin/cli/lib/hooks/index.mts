// The hook dispatcher's shared parts: event and host names, the payload each host
// sends turned into one shape, where the game project is, the output each host reads, the size caps and the heartbeat.
// `pixelriver hook <Event> [--host claude|codex|copilot]` (commands/hook.mts) runs one handler module per event
// (`export async function handle(ctx)`); a missing module is no handler.
//
// Output formats (checked against the hosts' docs, 2026-10-24):
// - Claude Code and Codex: `hookSpecificOutput.additionalContext` (+ `hookEventName`), PreToolUse
//   `permissionDecision: "deny"` with `permissionDecisionReason`, Stop/SubagentStop `decision: "block"` with `reason`.
//   Codex takes additionalContext only on SessionStart, PreToolUse, PostToolUse, UserPromptSubmit and SubagentStart, so
//   Stop context becomes a block reason there and SubagentStop context is dropped. Claude TaskCompleted blocks by exit 2.
//   Notification and PostToolUseFailure (Claude Code only) print nothing: the hook only records
//   that a prompt waits, was answered, or that a call ended in a failure.
// - Copilot CLI: stdout is one JSON object: `additionalContext`, preToolUse `permissionDecision`/`permissionDecisionReason`,
//   agentStop/subagentStop `decision`/`reason`. A preToolUse hook that exits non-zero denies the tool: always exit 0.
// The dispatcher never emits an allow decision: a hook never approves a tool the user would be asked about.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { PROJECT_FILE, findProjectRoot } from '../project-root.mts';
import { ensureScratch, writeJsonAtomic } from '../services/ledger.mts';
import { detectHostCard } from '../host.mts';
import { inCodex } from '../services/sandbox.mts';
import { linkBelowScratch } from '../paths.mts';

/** The events the dispatcher knows, and the handler module that serves each. */
export const HANDLER_FILES: Readonly<Record<string, string>> = Object.freeze({
  SessionStart: 'session-start.mts',
  PreToolUse: 'pre-tool.mts',
  PermissionRequest: 'permission-request.mts',
  PostToolUse: 'post-tool.mts',
  UserPromptSubmit: 'prompt-submit.mts',
  SubagentStart: 'subagent-start.mts',
  SubagentStop: 'subagent-stop.mts',
  Stop: 'stop.mts',
  TaskCompleted: 'task-completed.mts',
  Notification: 'notification.mts',
  // a failed tool call only records (activity.mts: the call ended, a wait at its prompt with it): the handler that never answers
  PostToolUseFailure: 'notification.mts',
});
export const HOOK_EVENTS = Object.freeze(Object.keys(HANDLER_FILES));
export type HookHost = 'claude' | 'codex' | 'copilot';
export const HOOK_HOSTS: readonly HookHost[] = Object.freeze(['claude', 'codex', 'copilot']);
const isHookHost = (v: unknown): v is HookHost => typeof v === 'string' && HOOK_HOSTS.some((h) => h === v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Host spellings of the events (Copilot camelCase), lower-cased, to the dispatcher's name. */
const EVENT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  sessionstart: 'SessionStart',
  pretooluse: 'PreToolUse',
  permissionrequest: 'PermissionRequest',
  posttooluse: 'PostToolUse',
  userpromptsubmit: 'UserPromptSubmit',
  userpromptsubmitted: 'UserPromptSubmit',
  subagentstart: 'SubagentStart',
  subagentstop: 'SubagentStop',
  stop: 'Stop',
  agentstop: 'Stop',
  taskcompleted: 'TaskCompleted',
  // Copilot's notification hook (matcher agent_completed in copilot-hooks.json): a background helper finished, which
  // the SubagentStop handler turns into one line (Copilot's own subagentStop takes no context)
  notification: 'SubagentStop',
});

/**
 * The dispatcher's event name for a host's spelling, or null for an event it does not serve. The dispatcher's own
 * names as written come first: Claude Code's `Notification` (hooks.json) is an event of its own, while Copilot's
 * lower-case `notification` (copilot-hooks.json) is a helper that finished.
 */
export function normalizeEvent(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  if (Object.hasOwn(HANDLER_FILES, name)) return name;
  const key = name.toLowerCase();
  return Object.hasOwn(EVENT_ALIASES, key) ? EVENT_ALIASES[key] : null;
}

/**
 * Characters of context a handler may add per event (2,000 by default; SubagentStart 4,000;
 * SessionStart 4,000, its own budget beyond BRIEF_MAX so the wiki orientation fits after the services brief).
 */
export const DEFAULT_HOOK_CAP = 2000;
export const EVENT_CAPS: Readonly<Record<string, number>> = Object.freeze({ SessionStart: 4000, SubagentStart: 4000 });
/** Longest stdin payload read (a PostToolUse after a large Write carries the whole file). */
export const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;

export const capFor = (event: string): number => (Object.hasOwn(EVENT_CAPS, event) ? EVENT_CAPS[event] : DEFAULT_HOOK_CAP);

/** At most `max` characters, cut on a line or word boundary with an ellipsis. */
export function clampText(text: unknown, max: number) {
  const s = String(text ?? '');
  if (s.length <= max) return s;
  const cut = s.slice(0, Math.max(0, max - 1));
  const at = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '));
  return `${at > max * 0.6 ? cut.slice(0, at) : cut}…`;
}

type Env = Record<string, string | undefined>;
const isSet = (env: Env | undefined, name: string) => {
  const v = env?.[name];
  return typeof v === 'string' && v.trim() !== '';
};

/**
 * Which host ran the hook: the `--host` flag (Claude Code's and Copilot's hook files pass their own, Codex's its Windows
 * form, commandWindows), else Codex by the markers only Codex hooks carry (the payload's turn_id,
 * the PLUGIN_ROOT it sets for plugin hooks), else the host card detectHost picks from the environment (host.mts
 * detectHostCard, strong markers only: CLAUDECODE before Codex's own CODEX_SESSION_ENV variables, as in `pixelriver
 * capabilities --host`), else Claude Code. A user-set CODEX_HOME or an inherited CODEX_THREAD_ID is configuration, not
 * a Codex session; a Codex session started from a Claude Code shell inherits CLAUDECODE=1, which is why Codex's own hook
 * markers come first. Claude Code and Codex read the same output, so a wrong guess between them changes only
 * Stop/SubagentStop context and the session-start CLI line. Never throws.
 *   `cards`: host cards to pick from (tests); default the plugin's and $PIXELRIVER_HOME/hosts'
 */
export function detectHookHost({ flag, env = process.env, payload = {}, cards }: {
    flag?: unknown; env?: Env; payload?: Record<string, unknown>; cards?: NonNullable<Parameters<typeof detectHostCard>[0]>['cards'];
  } = {}): HookHost {
  const named = typeof flag === 'string' ? flag.toLowerCase() : null;
  if (isHookHost(named)) return named;
  if (payload?.turn_id !== undefined || isSet(env, 'PLUGIN_ROOT')) return 'codex';
  try {
    const family = detectHostCard({ env, cards, strongOnly: true })?.family;
    if (isHookHost(family)) return family;
  } catch {
    // an unreadable card folder: the env rule below
  }
  if (env?.CLAUDECODE === '1') return 'claude';
  return inCodex(env) ? 'codex' : 'claude';
}

/** Copilot and Codex tool names to Claude Code's, so handlers match one set. */
const TOOL_NAMES: Readonly<Record<string, string>> = Object.freeze({
  bash: 'Bash',
  shell: 'Bash',
  local_shell: 'Bash',
  powershell: 'PowerShell',
  edit: 'Edit',
  str_replace: 'Edit',
  str_replace_editor: 'Edit',
  create: 'Write',
  write: 'Write',
  view: 'Read',
  read: 'Read',
  apply_patch: 'apply_patch',
});

/** Copilot sends toolArgs as a JSON string (or an object). */
function toolArgs(v: unknown): Record<string, unknown> | undefined {
  if (isRecord(v)) return v;
  if (typeof v !== 'string') return undefined;
  try {
    const parsed: unknown = JSON.parse(v);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One payload shape for every host: Claude Code's snake_case fields (cwd, source, tool_name, tool_input, prompt,
 * stop_hook_active, session_id, transcript_path, last_assistant_message, agent_id, agent_type), filled from Copilot's
 * camelCase fields; the host's own fields stay as they were.
 * @param raw the parsed stdin JSON
 * @param [o] `source`: the `--source` flag (wins over the payload's)
 */
export function normalizePayload(raw: unknown, { source }: { source?: string } = {}): Record<string, unknown> {
  const p: Record<string, unknown> = isRecord(raw) ? raw : {};
  const out: Record<string, unknown> = { ...p };
  const pick = (...keys: string[]) => keys.map((k) => p[k]).find((v) => v !== undefined && v !== null);
  const cwd = pick('cwd');
  if (typeof cwd === 'string' && cwd) out.cwd = cwd;
  const src = typeof source === 'string' && source ? source : pick('source');
  if (src !== undefined) out.source = src;
  const tool = pick('tool_name', 'toolName');
  if (typeof tool === 'string') out.tool_name = Object.hasOwn(TOOL_NAMES, tool.toLowerCase()) ? TOOL_NAMES[tool.toLowerCase()] : tool;
  const input = isRecord(p.tool_input) ? p.tool_input : toolArgs(p.toolArgs);
  if (input) out.tool_input = input;
  const fields = {
    stop_hook_active: ['stop_hook_active', 'stopHookActive'],
    session_id: ['session_id', 'sessionId'],
    transcript_path: ['transcript_path', 'transcriptPath'],
    last_assistant_message: ['last_assistant_message', 'response'],
    agent_id: ['agent_id', 'agentId'],
    agent_type: ['agent_type', 'agentType', 'agentName'],
  };
  for (const [key, names] of Object.entries(fields)) {
    const v = pick(...names);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/**
 * The PixelRiver project the hook is about: the first of the payload's cwd, the host's project-dir variable and the
 * process's own folder that lies in a project (pixelriver/project.json there or above).
 * @param payload normalized
 */
export function projectRootFor(payload: Record<string, unknown>, { env = process.env, cwd = process.cwd() }: { env?: Env; cwd?: string } = {}): string | null {
  const starts = [payload?.cwd, env?.CLAUDE_PROJECT_DIR, cwd].filter((s): s is string => typeof s === 'string' && s.trim() !== '');
  for (const start of starts) {
    const root: string = findProjectRoot(start); // `start` itself when no folder up from it holds the project file
    if (existsSync(path.join(root, PROJECT_FILE))) return root;
  }
  return null;
}

/** what a handler returns (or null) */
export type HookResult = { context?: string, decision?: 'deny'|'block'|'allow', reason?: string, continue?: string,
  systemMessage?: string };

/** What the dispatcher prints, and how it exits. */
export type HookOutput = { stdout: string; stderr: string; exitCode: number };
/** A handler's result in the parts every host's format is made from. */
type Parts = { context: string | null; reason: string | null; deny: boolean; block: boolean };

const json = (v: unknown) => JSON.stringify(v);
/** Events where Codex reads additionalContext (codex-rs hooks discovery). */
const CODEX_CONTEXT = new Set(['SessionStart', 'PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'SubagentStart']);
/** Events whose hook only records (prompt-wait state): nothing is printed for them, whatever a handler returned. */
const RECORD_ONLY = new Set(['Notification', 'PostToolUseFailure']);

/**
 * What to print (and the exit code) for a handler's result, in the host's format. Text is clamped to the event's cap.
 */
export function formatHookOutput({ host, event, result }: { host: string; event: string; result: HookResult | null }): HookOutput {
  const none = { stdout: '', stderr: '', exitCode: 0 };
  if (!result || typeof result !== 'object' || Array.isArray(result) || RECORD_ONLY.has(event)) return none;
  const cap = capFor(event);
  const context = typeof result.context === 'string' && result.context.trim() ? clampText(result.context, cap) : null;
  const reason = typeof result.reason === 'string' && result.reason.trim() ? clampText(result.reason, cap) : null;
  const parts = { context, reason, deny: result.decision === 'deny' && reason !== null, block: result.decision === 'block' && reason !== null };
  if (host === 'copilot') return copilotOutput(event, parts);
  return claudeCodexOutput(host, event, result, parts);
}

function claudeCodexOutput(host: string, event: string, result: HookResult, { context, reason, deny, block }: Parts): HookOutput {
  const out: Record<string, unknown> = {};
  const specific: Record<string, unknown> = { hookEventName: event };
  if (event === 'TaskCompleted') {
    // Claude Code: exit 2 refuses the completion and shows stderr to the model; additionalContext is not read here.
    if (block || deny) return { stdout: '', stderr: `${reason}\n`, exitCode: 2 };
  } else if (event === 'PreToolUse') {
    if (deny) Object.assign(specific, { permissionDecision: 'deny', permissionDecisionReason: reason });
    if (context) specific.additionalContext = context;
  } else if (event === 'PermissionRequest') {
    // only ever a refusal: an approval is the user's, or Codex's reviewer's
    if (deny) specific.decision = { behavior: 'deny', message: reason };
  } else if (event === 'Stop' || event === 'SubagentStop') {
    if (block) Object.assign(out, { decision: 'block', reason });
    else if (context && host === 'codex' && event === 'Stop') Object.assign(out, { decision: 'block', reason: context });
    else if (context && host !== 'codex') specific.additionalContext = context;
  } else if (event === 'UserPromptSubmit' && block) {
    // the message never reaches the agent; both hosts show the reason to the user (prompt-submit.mts homeWord)
    Object.assign(out, { decision: 'block', reason });
  } else if (context && (host !== 'codex' || CODEX_CONTEXT.has(event))) {
    specific.additionalContext = context;
  }
  if (Object.keys(specific).length > 1) out.hookSpecificOutput = specific;
  if (typeof result.continue === 'string' && result.continue.trim()) Object.assign(out, { continue: false, stopReason: clampText(result.continue, DEFAULT_HOOK_CAP) });
  if (typeof result.systemMessage === 'string' && result.systemMessage.trim()) out.systemMessage = clampText(result.systemMessage, DEFAULT_HOOK_CAP);
  return { stdout: Object.keys(out).length ? `${json(out)}\n` : '', stderr: '', exitCode: 0 };
}

function copilotOutput(event: string, { context, reason, deny, block }: Parts): HookOutput {
  let out: Record<string, unknown> | null = null;
  if (event === 'PreToolUse') {
    if (deny) out = { permissionDecision: 'deny', permissionDecisionReason: reason };
    if (context) out = { ...(out ?? {}), additionalContext: context };
  } else if (event === 'Stop') {
    if (block) out = { decision: 'block', reason };
    else if (context) out = { decision: 'block', reason: context };
  } else if (event === 'SubagentStop') {
    // subagentStop reads only decision/reason; context comes only from the notification hook (agent_completed), which
    // Copilot injects as additionalContext
    if (block) out = { decision: 'block', reason };
    else if (context) out = { additionalContext: context };
  } else if (event !== 'TaskCompleted' && context) {
    out = { additionalContext: context };
  }
  return { stdout: out ? `${json(out)}\n` : '', stderr: '', exitCode: 0 };
}

// ------------------------------------------------------------------------------------------------ heartbeat

/**
 * `.pixelriver/hooks/heartbeat.json`: `{ "<Event>": { "at": ISO, "host": "...", "hosts": { "<host>": ISO } } }`, written by
 * every dispatched hook. `at`/`host` are the event's last run; `hosts` keeps each host's last run, so a
 * Claude Code run never stands in for Codex (Claude Code and Codex share a project). A SessionStart
 * also records `sessions: { "<host>": { "source"?: "...", "sessionAt"?: ISO } }`: each host's source (startup, resume,
 * clear, compact, fork; none when the payload names none) and when its session started, which a compaction, a resume
 * or a fork keeps (CONTINUING_SOURCES: the session goes on, so it takes the same host's start). The last run's `source` and `sessionAt` are also at the top, so
 * budget.mts lastSessionStart can start a budget clock at a later session's start. `processAt`: when the host's process
 * last started (a startup, a resume or a fork, PROCESS_SOURCES; a compaction or a clear keeps it), and `processes`: the
 * same per session id (the newest PROCESSES_KEPT), so another session started in the game folder never stands in for
 * this one's: a background task this session launched before its own process started died with the old process
 * (stop.mts backgroundWork).
 */
export const HEARTBEAT_FILE = path.join('.pixelriver', 'hooks', 'heartbeat.json');
/** An event already recorded this recently (same host) is not written again. */
export const HEARTBEAT_REFRESH_MS = 60_000;
/** A last hook run older than this does not show the hooks as running (a session with working hooks writes one per event). */
export const HOOKS_STALE_MIN = 24 * 60;

const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
/** A SessionStart source as hosts name it (Claude Code and Codex: startup, resume, clear, compact; fork). */
const SOURCE_RE = /^[a-z][a-z-]{0,19}$/;
/**
 * SessionStart sources that go on with a session already started (its `sessionAt` is kept): a compaction, a resume and
 * a fork. A clear starts a new conversation, so it starts a new session like a startup.
 */
export const CONTINUING_SOURCES: ReadonlySet<string> = Object.freeze(new Set(['compact', 'resume', 'fork']));
/** SessionStart sources that start a new host process (its background tasks from before are gone). */
export const PROCESS_SOURCES: ReadonlySet<string> = Object.freeze(new Set(['startup', 'resume', 'fork']));
/** The source a SessionStart payload names, lower-cased, or undefined. */
const sourceOf = (v: unknown) => (typeof v === 'string' && SOURCE_RE.test(v.trim().toLowerCase()) ? v.trim().toLowerCase() : undefined);

/** A session id as hosts send it (build-lease.mts payloadSession's rule). */
const SESSION_ID_RE = /^[\w.:-]{4,128}$/;
/** Process starts kept per host, one per session id: the newest. */
export const PROCESSES_KEPT = 20;
/** The session ids and times of a `processes` record that read (anything else is left out). */
const processesOf = (v: unknown): Record<string, string> | undefined => {
  if (!isRecord(v)) return undefined;
  const ok = Object.entries(v).filter((e): e is [string, string] => SESSION_ID_RE.test(e[0]) && isTime(e[1]));
  return ok.length ? Object.fromEntries(ok.sort((a, b) => Date.parse(b[1]) - Date.parse(a[1])).slice(0, PROCESSES_KEPT)) : undefined;
};

/**
 * A host's SessionStart session: its source and when it started; when its process last started, and that per
 * session id (`processes`).
 */
type SessionInfo = { source?: string; sessionAt?: string; processAt?: string; processes?: Record<string, string> };
/** One event's heartbeat entry. `host` is absent only in a file whose writer recorded none that reads. */
export type Beat = { at: string; host?: string; hosts?: Record<string, string>; source?: string; sessionAt?: string; sessions?: Record<string, SessionInfo> };

export function readHeartbeat(root: string): Record<string, Beat> {
  try {
    const data: unknown = JSON.parse(readFileSync(path.join(root, HEARTBEAT_FILE), 'utf8'));
    if (!isRecord(data)) return {};
    const out: Record<string, Beat> = {};
    for (const [event, v] of Object.entries(data)) {
      if (!isRecord(v) || !isTime(v.at)) continue;
      const hosts: Record<string, string> = {};
      if (isRecord(v.hosts)) for (const [h, at] of Object.entries(v.hosts)) if (isHookHost(h) && isTime(at)) hosts[h] = at;
      const beat: Beat = { at: v.at, ...(typeof v.host === 'string' ? { host: v.host } : {}), ...(Object.keys(hosts).length ? { hosts } : {}), ...sessionFields(v) };
      const sessions: Record<string, SessionInfo> = {};
      if (isRecord(v.sessions)) for (const [h, x] of Object.entries(v.sessions)) if (isHookHost(h) && isRecord(x)) sessions[h] = sessionFields(x);
      if (Object.keys(sessions).length) beat.sessions = sessions;
      out[event] = beat;
    }
    return out;
  } catch {
    return {};
  }
}

/** When `host` last ran `beat`'s event (files written before `hosts` existed: its `at` when `host` matches). */
const lastRunOf = (beat: Beat | undefined, host: string): string | undefined => beat?.hosts?.[host] ?? (beat?.host === host ? beat.at : undefined);
/** The valid `source` and `sessionAt` of a heartbeat entry or a `sessions` entry. */
const sessionFields = (v: Record<string, unknown>): SessionInfo => {
  const source = sourceOf(v.source);
  const processes = processesOf(v.processes);
  return { ...(source ? { source } : {}), ...(isTime(v.sessionAt) ? { sessionAt: v.sessionAt } : {}), ...(isTime(v.processAt) ? { processAt: v.processAt } : {}), ...(processes ? { processes } : {}) };
};
/**
 * The SessionStart sessions per host: `sessions`, else (a file written before it existed) the top-level source and
 * start, under the host that wrote them (a run that was no compaction started its session at `at`).
 */
function sessionsOf(beat: Beat | undefined): Record<string, SessionInfo> {
  if (beat?.sessions) return beat.sessions;
  if (!beat?.source || !isHookHost(beat.host)) return {};
  const sessionAt = beat.sessionAt ?? (beat.source !== 'compact' ? beat.at : undefined);
  return { [beat.host]: { source: beat.source, ...(sessionAt ? { sessionAt } : {}) } };
}

/**
 * When `host`'s process last started, from its last SessionStart (heartbeat `processAt`), or null when none is recorded.
 * With `session` (the payload's session id): when that session's own process last started (`processes`), never another
 * session's in the same folder; null when none is recorded for it.
 */
export function processStartedAt(root: string, host: string, session: string | null = null): string | null {
  const info = sessionsOf(readHeartbeat(root).SessionStart)[host];
  if (session !== null) return info?.processes?.[session] ?? null;
  return info?.processAt ?? null;
}

/** When a host process last started in this project, whatever host and session (SessionStart's `processAt`), or null when none is recorded. */
export function lastProcessStart(root: string): string | null {
  return Object.values(sessionsOf(readHeartbeat(root).SessionStart)).flatMap((s) => (s.processAt ? [s.processAt] : [])).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
}

/**
 * Record that `event` ran under `host` now. Best effort: an unwritable folder never fails the hook. A SessionStart
 * records `host`'s session in `sessions`: its `source` and `sessionAt` (now, or after a compaction, resume or fork the start `host`
 * recorded before; another host's start never stands in), also at the top when it names a source; the other hosts'
 * sessions are kept. A process start (PROCESS_SOURCES) also goes under `session` (the payload's session id) in
 * `processes`. A new source, or a session id whose process start is not recorded yet, is written even within
 * HEARTBEAT_REFRESH_MS.
 * @returns whether the file was written
 */
export async function writeHeartbeat(root: string, { event, host, now = new Date(), source, session }: { event: string; host: string; now?: Date; source?: unknown; session?: unknown }): Promise<boolean> {
  try {
    const beats = readHeartbeat(root);
    const last = beats[event];
    const start = event === 'SessionStart';
    const src = start ? sourceOf(source) : undefined;
    const sessions = start ? sessionsOf(last) : {};
    const prev = lastRunOf(last, host);
    const t = now.getTime();
    const sameSource = src === undefined || src === sessions[host]?.source;
    // a startup, a resume or a fork starts a new process: the old one's background tasks are gone
    const newProcess = src !== undefined && PROCESS_SOURCES.has(src);
    const sid = typeof session === 'string' && SESSION_ID_RE.test(session) ? session : null;
    const unrecorded = newProcess && sid !== null && sessions[host]?.processes?.[sid] === undefined;
    if (sameSource && !unrecorded && prev && t - Date.parse(prev) < HEARTBEAT_REFRESH_MS && Date.parse(prev) <= t) return false;
    const at = now.toISOString();
    const earlier: Record<string, string> = last ? (last.hosts ?? (isHookHost(last.host) ? { [last.host]: last.at } : {})) : {};
    const entry: Beat = { at, host, hosts: { ...earlier, [host]: at } };
    if (start) {
      // a compaction, a resume or a fork continues the session: it keeps the start this host recorded before (none
      // recorded: none, so budget.mts falls back to init's time); a startup or a clear (a new conversation) starts one
      const started = src !== undefined && CONTINUING_SOURCES.has(src) ? sessions[host]?.sessionAt : at;
      const mine: SessionInfo = { ...(src ? { source: src } : {}), ...(started ? { sessionAt: started } : {}) };
      const processAt = newProcess ? at : sessions[host]?.processAt;
      // each session's own process start: another session started in the folder never stands in for this one's
      const processes = newProcess && sid !== null ? processesOf({ ...sessions[host]?.processes, [sid]: at }) : sessions[host]?.processes;
      entry.sessions = { ...sessions, [host]: { ...mine, ...(processAt ? { processAt } : {}), ...(processes ? { processes } : {}) } };
      if (src) Object.assign(entry, mine);
    }
    beats[event] = entry;
    const file = path.join(root, HEARTBEAT_FILE);
    if (linkBelowScratch(file)) return false; // never written through a linked folder
    ensureScratch(root, { noLinks: true });
    writeJsonAtomic(file, beats);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------------------------------ the run log

/**
 * `.pixelriver/hooks/runs.jsonl`: one line when a dispatched hook starts (`{ event, pid, start }`) and one when it ends
 * (the same fields, `ms` and, when its handler threw, `error`; `late: true` when the handler ran past the dispatcher's
 * own deadline and its answer was dropped). A start with no end is a run the host cut off at its timeout (or a process
 * that crashed); a late end is one the dispatcher gave up on: either way its guards and records were skipped (a lost
 * SubagentStop leaves a helper open). Only runs inside a PixelRiver project are logged, from the moment the project is
 * known: a run cut off before that (node start-up, the stdin read) leaves no line. Kept small: past
 * HOOK_RUNS_MAX_BYTES the file moves to runs.old.jsonl and a new one starts.
 */
export const HOOK_RUNS_FILE = path.join('.pixelriver', 'hooks', 'runs.jsonl');
export const HOOK_RUNS_MAX_BYTES = 256 * 1024;
/** A start older than this with no end was cut off (a hook process ends itself within half of that: hook.mts HOOK_DEADLINE_MS). */
export const CUT_OFF_AFTER_MS = 30_000;
/** Cut-off runs this recent are reported. */
export const CUT_OFF_WINDOW_MIN = 24 * 60;

/** One run: what it records at its start, and at its end. */
export type HookRun = { event: string; pid: number; start: string };

/** Append one run line (best effort: never fails the hook, never writes through a link). */
function appendRunLine(root: string, line: Record<string, unknown>, { rotate = false }: { rotate?: boolean } = {}) {
  try {
    const file = path.join(root, HOOK_RUNS_FILE);
    if (linkBelowScratch(file)) return;
    ensureScratch(root, { noLinks: true });
    mkdirSync(path.dirname(file), { recursive: true });
    if (rotate) {
      try {
        if (statSync(file).size > HOOK_RUNS_MAX_BYTES) renameSync(file, path.join(root, '.pixelriver', 'hooks', 'runs.old.jsonl'));
      } catch {
        // no file yet, or another hook moved it first
      }
    }
    appendFileSync(file, `${JSON.stringify(line)}\n`);
  } catch {
    // a read-only project: nothing is logged
  }
}

/** Log a hook's start; the run to hand to hookRunEnded. */
export function hookRunStarted(root: string, { event, now = new Date(), pid = process.pid }: { event: string; now?: Date; pid?: number }): HookRun {
  const run = { event, pid, start: now.toISOString() };
  appendRunLine(root, run, { rotate: true });
  return run;
}

/**
 * Log a hook's end: how long it ran, when its handler threw the error's first line, and `late` when the handler ran
 * past the dispatcher's deadline (its answer dropped, so its guards were skipped).
 */
export function hookRunEnded(root: string, run: HookRun, { now = new Date(), error = null, late = false }: { now?: Date; error?: string | null; late?: boolean } = {}) {
  const ms = Math.max(0, now.getTime() - Date.parse(run.start));
  appendRunLine(root, { ...run, ms, ...(error ? { error: error.split(/\r?\n/)[0].slice(0, 200) } : {}), ...(late ? { late: true } : {}) });
}

/**
 * The runs cut off within CUT_OFF_WINDOW_MIN, oldest first: by the host (a start with no end, older than
 * CUT_OFF_AFTER_MS) or by the dispatcher's own deadline (an end marked `late`). [] when the log cannot be read.
 */
export function cutOffHooks(root: string, { now = new Date() }: { now?: Date } = {}): HookRun[] {
  let text = '';
  try {
    text = readFileSync(path.join(root, HOOK_RUNS_FILE), 'utf8');
  } catch {
    return [];
  }
  const starts = new Map<string, HookRun>();
  const ended = new Set<string>();
  const late = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(v) || typeof v.event !== 'string' || typeof v.pid !== 'number' || !isTime(v.start)) continue;
    const key = `${v.pid}|${v.start}|${v.event}`;
    if (typeof v.ms === 'number') {
      ended.add(key);
      if (v.late === true) late.add(key);
    } else starts.set(key, { event: v.event, pid: v.pid, start: v.start });
  }
  const t = now.getTime();
  const recent = (r: HookRun) => t - Date.parse(r.start) <= CUT_OFF_WINDOW_MIN * 60_000;
  return [...starts].filter(([key, r]) => recent(r) && (late.has(key) || (!ended.has(key) && t - Date.parse(r.start) > CUT_OFF_AFTER_MS))).map(([, r]) => r);
}

/**
 * The newest hook run recorded in the project, for status lines: `{ lastEvent, host, at, ageMin }`, or null when no
 * PixelRiver hook has run here. With `host`, only that host's runs count (the Codex gateway asks for 'codex').
 * `cutOff` (only when there are some): how many runs were cut off in the last day (cutOffHooks), and the newest.
 */
export function hooksStatus(root: string, { now = new Date(), host }: { now?: Date; host?: string } = {}) {
  const runs = Object.entries(readHeartbeat(root))
    .map(([event, beat]) => ({ event, by: host ?? beat.host, at: host ? lastRunOf(beat, host) : beat.at }))
    .filter((r): r is { event: string; by: string | undefined; at: string } => typeof r.at === 'string')
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (!runs.length) return null;
  const { event: lastEvent, by, at } = runs[0];
  const cut = cutOffHooks(root, { now });
  const last = cut.at(-1);
  const ageMin = (iso: string) => Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 60_000));
  return { lastEvent, host: by, at, ageMin: ageMin(at), ...(last ? { cutOff: { count: cut.length, event: last.event, ageMin: ageMin(last.start) } } : {}) };
}

const TRUST_HINT = 'if the host asks, trust the PixelRiver hooks (under Codex in /hooks; after an update, trust any it shows as changed); they also stay off where the host finds a Node older than 24 (node --version), and in a Claude Code older than 2.1.139 (claude --version)';
/** What the status lines print about the hooks. */
export const NO_HOOKS_LINE = `no PixelRiver hook has run here: ${TRUST_HINT}`;

/** "under 1 min ago", "N min ago", "N h ago", "N days ago". */
function ageText(min: number) {
  if (min < 1) return 'under 1 min ago';
  if (min < 120) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h ago`;
  return `${Math.floor(min / (24 * 60))} days ago`;
}

/**
 * "hooks active (last N min ago)"; with no run recorded, or only one older than `staleMin`, the trust hint instead.
 */
export function hooksLine(status: (Omit<NonNullable<ReturnType<typeof hooksStatus>>, 'cutOff'> & { cutOff?: { count: number; event: string; ageMin: number } }) | null, { staleMin = HOOKS_STALE_MIN }: { staleMin?: number } = {}) {
  if (!status) return NO_HOOKS_LINE;
  if (status.ageMin >= staleMin) return `no PixelRiver hook has run here in the last ${Math.round(staleMin / 60)} h (last ${ageText(status.ageMin)}): ${TRUST_HINT}`;
  return `hooks active (last ${ageText(status.ageMin)})${cutOffText(status.cutOff)}`;
}

/** ", 2 runs cut off by a timeout in the last day (the last a PreToolUse 5 min ago), so their guards were skipped", or ''. */
function cutOffText(c: { count: number; event: string; ageMin: number } | undefined) {
  if (!c) return '';
  return `, ${c.count} ${c.count === 1 ? 'run' : 'runs'} cut off by a timeout in the last day (the last a ${c.event} ${ageText(c.ageMin)}), so ${c.count === 1 ? 'its' : 'their'} guards and records were skipped (a slow machine: fewer gates and browsers at once)`;
}
