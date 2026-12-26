// What the main agent is doing right now: `.pixelriver/activity.json`
// `{ state: 'coding'|'running'|'waiting-on-owner'|'idle', command?, startedAt, etaSec?, at }`, written by the hook
// dispatcher (commands/hook.mts) as the tool hooks run: before a shell command it is `running <command>`, after any tool
// `coding`, at the end of a turn (Stop, not blocked) `waiting-on-owner` (with `question`, the message's last question
// line), and when the owner writes again `coding`. A prompt only the terminal shows (Notification: a command to approve,
// a question card; a PreToolUse of a question tool) is `waiting-on-owner` with `wait` ('approve' or 'question') until
// the agent's next event (a result, a failure, an answered MCP form). An asynchronous question tool's result is only an
// acknowledgement, so its wait does not end there: while question-wait.mts holds the session's questions as owed, the
// record stays `waiting-on-owner` with `wait: 'question'` and the first question asked, whatever other tool comes back
// (a command that runs shows as running), until the owner writes; it is answered in chat, not at a terminal prompt
// (chatWait), a turn that ends meanwhile leaves the ordinary record of an ended turn, and with no event for
// RUNNING_STALE_MS it goes stale as an approval prompt does. The statusline and `pixelriver status` read it, so the owner can tell a long command from a
// stuck session without asking. An estimate (`etaSec`) is how long the same command took last time
// (`.pixelriver/hooks/command-times.json`). A state nothing refreshed for a while reads as `idle`. The state is the main
// agent's (a subagent's tool calls carry an agent id): a subagent's events only keep it fresh and count the helpers at
// work (`helpers`), except a helper's prompt, which waits on the owner too. While a fresh build lease names the driving session (build-lease.mts), another session's events go
// to `side` and never change the driver's state. Parallel shell calls are kept apart in `pending` (by tool_use_id, else
// by command); a call whose end no hook saw ends at the next turn boundary or once the agent moved on. Commands are
// shown short, one line, with anything that may be a secret masked. A gate running in the background (gate-run.mts)
// is read beside the record: while the session's own gate runs, its ended turn reads as the gate, not as "waiting on
// you" (a wait records its session; an 'approve' wait no hook ended goes stale after RUNNING_STALE_MS). A shell call
// that starts a gate is noted with its agent id (gate-run.mts noteGateStart), so a gate a helper started never reads as
// the main agent's approved call. Never throws.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { leaseState, payloadSession, shortId } from './build-lease.mts';
import { GATE_STARTS_FILE, gateRunText, liveGateRun, noteGateStart } from './gate-run.mts';
import type { GateRunKind } from './gate-run.mts';
import { promptAnswered, promptWait } from './hooks/notification.mts';
import { redactKeyShapes } from './key-shapes.mts';
import { ASYNC_QUESTION_TOOL_RE, isQuestionToolName } from './owner-words.mts';
import { owedAnswer } from './question-wait.mts';
import { gateRunOf, stripInert } from './hooks/pre-tool.mts';
import { watchEnded } from './listening.mts';
import { ensureScratch, writeJsonAtomic } from './services/ledger.mts';
import { linkBelowScratch } from './paths.mts';

export const ACTIVITY_FILE = path.join('.pixelriver', 'activity.json');
export const TIMES_FILE = path.join('.pixelriver', 'hooks', 'command-times.json');
export type ActivityState = 'coding' | 'running' | 'waiting-on-owner' | 'idle';
/** The states, in the pinned shape. */
export const ACTIVITY_STATES: readonly ActivityState[] = Object.freeze(['coding', 'running', 'waiting-on-owner', 'idle']);
/** `coding` that no hook refreshed for this long reads as idle; so do the helpers of an ended turn, whose own calls refresh it. */
export const IDLE_AFTER_MS = 10 * 60_000;
/**
 * A `running` command whose end no hook saw for this long (an interrupted turn: no Stop follows an Esc) reads as idle;
 * so does `coding` while helpers work (nothing the main agent does fires a hook while it waits on them).
 */
export const RUNNING_STALE_MS = 60 * 60_000;
/** A helper whose SubagentStop no hook saw stops counting after this long, however lively the rest is. */
const HELPERS_STALE_MS = 3 * 3600_000;
/** The longest command text kept. */
export const COMMAND_MAX = 80;
/** The longest question line kept from the message a turn ended with. */
export const QUESTION_MAX = 160;
/** How much of a command its label is read from. */
const LABEL_SCAN_CHARS = 20_000;
const MAX_TIMES = 100;
const MAX_PENDING = 8;
const MAX_HELPERS = 16;
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const MASK = '[redacted]';
/** A name that holds a secret: OPENAI_API_KEY, MY_TOKEN, DB_PASSWORD, client_secret, AUTH. */
const SECRET_NAME = String.raw`[A-Za-z0-9_]*(?:key|token|secret|pass(?:word|wd)?|pwd|auth|credential|cookie|session)[A-Za-z0-9_]*`;
/** A shell word's value: quoted, or up to the next space or separator. */
const VALUE = String.raw`(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s;&|]+)`;

/**
 * A shell call still running: its label, when it began, the last run's duration, and whether a later result outlived it.
 * A background call (`background`) is pending only until its launch returns: never shown as running, but a prompt that
 * asks to approve it names it. `about`: what the call does in the agent's own words, where the host sends them.
 */
type Pending = { command: string; about?: string; startedAt: string; etaSec?: number; outlived?: boolean; background?: boolean };
/** What the owner has to do at a terminal prompt. */
export type Wait = 'approve' | 'question';
/**
 * The record in .pixelriver/activity.json (`side`: another session's own record while the lease names a driver; `agent`:
 * the helper whose prompt waits, when a helper's notification said so).
 */
export type ActivityRecord = {
  state: ActivityState; startedAt?: string; at: string; command?: string; about?: string; etaSec?: number;
  pending?: Record<string, Pending>; helpers?: Record<string, string>;
  wait?: Wait; tool?: string; agent?: string; question?: string; session?: string; side?: SideRecord;
};
type SideRecord = Omit<ActivityRecord, 'side'> & { session: string };
/** The durations of past commands, by commandKey. */
type Times = Record<string, { sec: number; at: string }>;
/** A prompt that waits in another session's terminal, as readers show it. */
export type SideWait = { wait: Wait; command?: string; tool?: string; since: string; session: string };
/** The record as status lines read it (helpers counted, the live gate's text, another session's prompt). */
export type ActivityView = Omit<ActivityRecord, 'pending' | 'helpers' | 'side'> & {
  elapsedSec: number; helpers?: number; stale?: ActivityState; gate?: string; ownGate?: true; sideWait?: SideWait;
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const isState = (v: unknown): v is ActivityState => ACTIVITY_STATES.some((s) => s === v);
const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const positive = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/**
 * Values that may be secrets, masked: header values whose name says key, token, auth, secret or password; the value
 * after such a flag (--password, --token=, --api-key); `export NAME=…`, `set NAME=…` and `$env:NAME = …` (any name);
 * NAME=… anywhere with a secret-sounding name; curl's `-u user:password`; and long opaque strings (24 or more
 * characters of hex or base64 with letters and digits). Known key shapes are replaced first (key-shapes.mts).
 */
export function maskSecrets(line: string) {
  let s = redactKeyShapes(String(line ?? '')).text;
  // -H "Name: value" / --header 'Name: value' / -H Name:value
  s = s.replace(/(\s(?:-H|--header)(?:\s+|=))(["']?)([A-Za-z0-9_-]+)(\s*:\s*)([^"'\s][^"']*?|)(\2)(?=\s|$)/g, (m: string, lead: string, q: string, name: string, colon: string, value: string, close: string) => {
    if (!/key|token|secret|pass(?:word|wd)?|auth|credential|cookie|session/i.test(name) || !value || /\[redacted/.test(value)) return m;
    const scheme = /^(Bearer|Basic|Token)\s+/i.exec(value);
    return `${lead}${q}${name}${colon}${scheme ? scheme[0] : ''}${MASK}${close}`;
  });
  // --password hunter2, --token=abc, --api-key x, -p= is too common to read as a password
  s = s.replace(new RegExp(String.raw`(\s--?[A-Za-z0-9-]*(?:password|passwd|token|secret|api-?key|apikey|auth)[A-Za-z0-9-]*)(=|\s+)(?!-)${VALUE}`, 'gi'), (m: string, flag: string, sep: string) => `${flag}${sep}${MASK}`);
  s = s.replace(new RegExp(String.raw`(\s-u\s+)([^\s:]+):${VALUE}`, 'g'), `$1$2:${MASK}`);
  // export NAME=value, set NAME=value, $env:NAME = value: any value
  s = s.replace(new RegExp(String.raw`(\b(?:export|set)\s+[A-Za-z_][A-Za-z0-9_]*=)${VALUE}`, 'g'), `$1${MASK}`);
  s = s.replace(new RegExp(String.raw`(\$env:[A-Za-z_][A-Za-z0-9_]*\s*=\s*)${VALUE}`, 'gi'), `$1${MASK}`);
  // a URL's password: https://user:pass@host
  s = s.replace(/(\b[a-z][\w+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/gi, `$1${MASK}@`);
  // NAME=value anywhere (a query parameter too: ?token=abc), when the name sounds secret
  s = s.replace(new RegExp(String.raw`(^|[\s;&|(?])(${SECRET_NAME}=)(?!\[redacted)${VALUE}`, 'gi'), `$1$2${MASK}`);
  // long opaque strings: a 24+ run of hex or base64 characters with letters and digits masks its whole word
  s = s.replace(/[A-Za-z0-9+/=_-]{24,}/g, (word: string) => {
    const run = word.match(/[A-Za-z0-9+=]{24,}/g)?.find((r) => /\d.*\d/.test(r) && /[A-Za-z].*[A-Za-z]/.test(r) && !/^[a-z]+$/i.test(r));
    return run ? MASK : word;
  });
  return s;
}

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const nowMs = (now: Date | number | undefined) => (now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.now());

/**
 * A shell command as the status line shows it: its first real line, without heredoc bodies and commit messages, a
 * leading `cd … &&` and environment assignments, with key shapes replaced, at most COMMAND_MAX characters.
 */
export function commandLabel(command: unknown) {
  // the label needs only the command's start: a long one is cut first (heredoc stripping slows down on huge input)
  const raw = (Array.isArray(command) ? command.filter((a: unknown) => typeof a === 'string').join(' ') : String(command ?? '')).slice(0, LABEL_SCAN_CHARS);
  let line = stripInert(raw).split(/\r?\n/).map((l: string) => l.trim()).find((l: string) => l && !l.startsWith('#')) ?? '';
  line = line.replace(/^(?:cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*)+/, '');
  line = line.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, '');
  line = maskSecrets(line.replace(/\s+/g, ' '));
  return line.length > COMMAND_MAX ? `${line.slice(0, COMMAND_MAX - 1)}…` : line;
}

/**
 * A question line as the owner's row shows it: one line (control and line-separator characters become a space),
 * without markdown emphasis or code ticks, anything that may be a secret masked, at most QUESTION_MAX characters.
 * Null for no text.
 */
export function questionText(line: unknown): string | null {
  if (typeof line !== 'string') return null;
  const s = maskSecrets(line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim());
  if (!s) return null;
  return s.length > QUESTION_MAX ? `${s.slice(0, QUESTION_MAX - 1)}…` : s;
}

/** What marks text as code rather than words: a shell's operators, a flag, a path or a call. */
const CODE_RE = /[{}$;|<>\\=]|&&|(?:^|\s)--?[a-z]|\w\(|\w\/\w+[/.]/i;

/**
 * A shell call in words, as the owner reads it: the description the agent gave the call (Claude Code's Bash and
 * PowerShell `description`), on one line, secrets masked, at most COMMAND_MAX characters. Undefined for none, and for
 * one that is code itself.
 */
export function stepWords(description: unknown): string | undefined {
  const s = questionText(description)?.replace(/\.$/, '');
  if (!s || CODE_RE.test(s)) return undefined;
  return s.length > COMMAND_MAX ? `${s.slice(0, COMMAND_MAX - 1)}…` : s;
}

/** The words that name a command for its timing: up to three words before the first option, path or quote. */
export function commandKey(label: unknown) {
  const words: string[] = [];
  for (const w of String(label ?? '').split(' ')) {
    if (!w || /^[-"'$<>|&;(]/.test(w) || /[/\\=]/.test(w) || words.length >= 3) break;
    words.push(w);
  }
  return words.join(' ').toLowerCase();
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

/** The pending calls a record holds that read (a command and an ISO start). */
function pendingFrom(v: unknown): Record<string, Pending> | undefined {
  if (!isRecord(v)) return undefined;
  const out: Record<string, Pending> = {};
  for (const [k, p] of Object.entries(v)) {
    if (!isRecord(p) || typeof p.command !== 'string' || !isTime(p.startedAt)) continue;
    const etaSec = positive(p.etaSec);
    out[k] = { command: p.command, ...(str(p.about) ? { about: str(p.about) } : {}), startedAt: p.startedAt, ...(etaSec ? { etaSec } : {}), ...(p.outlived === true ? { outlived: true } : {}), ...(p.background === true ? { background: true } : {}) };
  }
  return out;
}

/** The fields of a record that read; null without a known state and an ISO `at`. */
function recordFrom(v: unknown): Omit<ActivityRecord, 'side'> | null {
  if (!isRecord(v) || !isState(v.state) || !isTime(v.at)) return null;
  const helpers: Record<string, string> = {};
  if (isRecord(v.helpers)) for (const [k, at] of Object.entries(v.helpers)) if (isTime(at)) helpers[k] = at;
  const pending = pendingFrom(v.pending);
  const etaSec = positive(v.etaSec);
  const wait = v.wait === 'approve' || v.wait === 'question' ? v.wait : undefined;
  const fields = { startedAt: isTime(v.startedAt) ? v.startedAt : undefined, command: str(v.command), about: str(v.about), etaSec, wait, tool: str(v.tool), agent: str(v.agent), question: str(v.question), session: str(v.session) };
  return {
    state: v.state,
    at: v.at,
    ...Object.fromEntries(Object.entries(fields).filter(([, x]) => x !== undefined)),
    ...(pending ? { pending } : {}),
    ...(isRecord(v.helpers) ? { helpers } : {}),
  };
}

/** The raw activity file, or null. */
function readRaw(root: string): ActivityRecord | null {
  const raw = readJson(path.join(root, ACTIVITY_FILE));
  const main = recordFrom(raw);
  if (!main || !raw) return null;
  const side = recordFrom(raw.side);
  const session = isRecord(raw.side) ? str(raw.side.session) : undefined;
  return { ...main, ...(side && session ? { side: { ...side, session } } : {}) };
}

/**
 * True when the record holds a wait at a prompt only a terminal shows (this session's or a side session's). A session
 * start ends such a prompt (the host that showed it restarted), so the dispatcher records the start before its handler
 * reads the owner's turn (commands/hook.mts).
 */
export function promptHeld(root: string): boolean {
  const a = readRaw(root);
  return Boolean(a && ((a.state === 'waiting-on-owner' && a.wait) || (a.side?.state === 'waiting-on-owner' && a.side.wait)));
}

/**
 * Whether a shell command (its label) starts a gate run of this kind (gate-run.mts kinds, as commands/scenario.mts
 * runKind gives them; a --quick runs as --changed at Finishing). A label cut short before its flags tells no kind.
 */
function startsGate(command: string | undefined, run: { kind: string; command: string }): boolean {
  const own = command ? gateKindOf(command) : null;
  if (!own) return false;
  // the record's kind, or (a record that names none reads as named) the kind its command gives
  return [run.kind, gateKindOf(run.command)].some((kind) => own === kind || (own === 'quick' && kind === 'changed'));
}

/** The kind of gate run (gate-run.mts kinds) a shell command starts, or null for none. */
function gateKindOf(text: string, { powershell = false }: { powershell?: boolean } = {}): GateRunKind | null {
  const g = gateRunOf(text, { powershell });
  return !g ? null : g.quick ? 'quick' : !g.all ? 'named' : g.changed ? 'changed' : 'all';
}

/**
 * Whether a gate run may be the call a wait asks about by whose call it is: a run that names no agent (the main
 * agent's, a host's with no session id, an older record) may be any; one a helper started is that helper's alone.
 */
const sameAgent = (agent: string | undefined, run: { agentId: string | null }) => run.agentId === null || run.agentId === (agent ?? null);

/**
 * Whether a gate run is the waiting session's own: its record names the same session. A record or a run that names
 * none (a host that gives no session id) cannot be told apart, so it is taken as its own, as before session ids.
 */
const ownRun = (session: string | undefined, run: { sessionId: string | null }) => !session || run.sessionId === null || run.sessionId === session;

/**
 * The main agent's activity as status lines show it: the file's fields plus `elapsedSec` (since `startedAt`) and
 * `stale` when a state nothing refreshed reads as idle, `gate` (gate-run.mts gateRunText) while a gate run is alive
 * (`ownGate` when it is the session's own: ownRun), and `sideWait` when another session waits at a terminal prompt.
 * Null when no hook wrote one.
 */
export function readActivity(root: string, { now }: { now?: Date | number } = {}): ActivityView | null {
  const a = readRaw(root);
  if (!a) return null;
  const t = nowMs(now);
  const started = a.startedAt ? Date.parse(a.startedAt) : Date.parse(a.at);
  const { pending: _pending, helpers: helperMap, side, ...fields } = a;
  let out: ActivityView = { ...fields, elapsedSec: Math.max(0, Math.round((t - started) / 1000)) };
  const quiet = t - Date.parse(a.at);
  // an ended turn waits on helpers no longer than something is heard of them, nor once its session closed
  const gone = a.state === 'waiting-on-owner' && !a.wait && (quiet > IDLE_AFTER_MS || watchEnded(root, Date.parse(a.at), t));
  const helpers = helperMap && !gone ? Object.values(helperMap).filter((h) => t - Date.parse(h) <= HELPERS_STALE_MS).length : 0;
  if (helpers) out.helpers = helpers;
  // a gate run with a fresh heartbeat (one small file): the agent waits on its own gate, not on the owner
  const run = liveGateRun(root, { now: t });
  if (run) {
    out.gate = gateRunText(run, { now: t });
    const own = ownRun(a.session, run);
    if (own) out.ownGate = true;
    // a gate of this session's that began after the approval prompt of a call that starts that kind of gate: the owner
    // approved, and the command runs. Another gate (another session's, a helper's, or one of another kind) leaves the wait
    if (out.wait === 'approve' && own && sameAgent(a.agent, run) && Date.parse(run.began) >= started && startsGate(out.command, run)) {
      const { wait: _w, tool: _t, ...rest } = out;
      out = { ...rest, state: 'running' };
    }
  }
  if (side && side.state === 'waiting-on-owner' && side.wait && t - Date.parse(side.at) <= RUNNING_STALE_MS) {
    out.sideWait = { wait: side.wait, ...(side.command ? { command: side.command } : {}), ...(side.tool ? { tool: side.tool } : {}), since: side.startedAt ?? side.at, session: shortId(side.session) };
  }
  // an approval prompt no hook ended (the host closed it) goes stale like a command whose end no hook saw; so do the
  // questions of an asynchronous question tool in a turn that never ended (a blocking card's call holds its turn)
  const staleWait = out.state === 'waiting-on-owner' && (out.wait === 'approve' || chatWait(out)) && quiet > RUNNING_STALE_MS;
  if ((a.state === 'coding' && quiet > (helpers ? RUNNING_STALE_MS : IDLE_AFTER_MS)) || (a.state === 'running' && quiet > RUNNING_STALE_MS) || staleWait) {
    const { wait: _w, tool: _t, ...rest } = out;
    return { ...rest, state: 'idle', stale: a.state, elapsedSec: Math.max(0, Math.round(quiet / 1000)) };
  }
  return out;
}

/** "45 s", "3 min", "2 h 5 min". */
export function durationText(sec: unknown) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return `${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

/**
 * Is a wait the questions an asynchronous question tool asked (question-wait.mts): the owner answers them in chat, and
 * no terminal prompt holds the agent.
 */
export const chatWait = (w: { wait?: Wait; tool?: string }): boolean => w.wait === 'question' && typeof w.tool === 'string' && ASYNC_QUESTION_TOOL_RE.test(w.tool);

/** What the owner does at a prompt: "approve git push origin main", "answer the question", "answer the agent's questions". */
export function waitWhat(w: { wait?: Wait; command?: string; tool?: string }) {
  if (w.wait === 'question') return chatWait(w) ? "answer the agent's questions" : 'answer the question';
  return `approve ${w.command || w.tool || 'a tool call'}`;
}

/** The types of the host's running tasks that are helpers of the agent (Claude Code's `background_tasks`). */
export const HELPER_TASKS: ReadonlySet<unknown> = new Set(['subagent', 'workflow']);

/**
 * How many helpers an ended turn waits on in place of the owner: they are still at work and the turn ended on no
 * question, so the end of one wakes the agent. 0 when it is the owner it waits on, and once nothing is heard of them
 * (readActivity).
 */
export const awaitedHelpers = (a: ActivityView): number => (a.state === 'waiting-on-owner' && !a.wait && !questionText(a.question) ? a.helpers ?? 0 : 0);
const atWork = (n: number) => `${n} helper${n === 1 ? '' : 's'} at work`;

const upperFirst = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * One phrase: "coding", "running npm test for 3 min (took about 5 min last time)", "waiting on you for 12 min",
 * "waiting on you: approve git push in the terminal (6 min)", "2 helpers at work" (awaitedHelpers), "gate running since
 * 14:05 (…)", "idle for 25 min".
 * Empty for no activity.
 */
export function activityText(a: ActivityView | null) {
  if (!a) return '';
  const took = a.etaSec ? ` (took about ${durationText(a.etaSec)} last time${a.elapsedSec > a.etaSec * 2 ? ', so it runs long this time' : ''})` : '';
  if (a.state === 'waiting-on-owner' && a.wait) return `waiting on you: ${waitWhat(a)} ${chatWait(a) ? 'in chat' : 'in the terminal'} (${durationText(a.elapsedSec)})`;
  // an ended turn while its own gate runs, or a quiet session while a gate runs: the agent waits on its gate
  if (a.gate && ((a.state === 'waiting-on-owner' && a.ownGate) || a.state === 'idle')) return a.gate;
  if (a.state === 'running') return `running ${a.command || 'a command'} for ${durationText(a.elapsedSec)}${took}`;
  if (a.state === 'waiting-on-owner') return awaitedHelpers(a) ? atWork(awaitedHelpers(a)) : `waiting on you for ${durationText(a.elapsedSec)}`;
  if (a.state === 'idle') return a.stale === 'running' ? `idle: no word from ${a.command || 'the last command'} for ${durationText(a.elapsedSec)}` : `idle for ${durationText(a.elapsedSec)}`;
  const helpers = a.helpers ?? 0;
  return helpers > 0 ? `coding (${helpers} helper${helpers === 1 ? '' : 's'} working)` : 'coding';
}

/** The agent has shown no sign for this long: the owner is told, and what to say in chat. */
export const QUIET_AFTER_MS = 10 * 60_000;

/**
 * The agent's state in the owner's words, for a page the owner reads: `{ state, text, quiet }`, or null with no
 * activity record. `state` is `coding`, `running`, `waiting` (on the owner) or `quiet`; `text` is "Your agent is
 * coding" (with helpers: "Your agent is coding with 2 helpers"), "Run the unit tests · 3 min (about 5 min last time)"
 * (the step in the agent's words, else "Running a command": never the command itself; `step` is those words),
 * "Waiting on you · 12 min", "Waiting on you · approve git push in your terminal · 6 min", "2 helpers at work"
 * (awaitedHelpers), "Gate running since 14:05
 * (…)" or "Quiet · 25 min"; `quiet` is true once nothing was heard for QUIET_AFTER_MS, when the owner should look at
 * the chat (never at a terminal prompt or while the gate runs: saying "continue" there is no answer).
 */
export function ownerActivity(a: ActivityView | null): { state: 'coding' | 'running' | 'waiting' | 'quiet'; text: string; quiet: boolean; step?: string } | null {
  if (!a) return null;
  if (a.state === 'waiting-on-owner' && a.wait) return { state: 'waiting', text: `Waiting on you · ${waitWhat(a)} ${chatWait(a) ? 'in chat' : 'in your terminal'} · ${durationText(a.elapsedSec)}`, quiet: false };
  if (a.gate && ((a.state === 'waiting-on-owner' && a.ownGate) || a.state === 'idle')) return { state: 'running', text: upperFirst(a.gate), quiet: false };
  if (a.state === 'running') {
    const last = a.etaSec ? ` (about ${durationText(a.etaSec)} last time)` : '';
    const step = a.about ? upperFirst(a.about) : 'Running a command';
    return { state: 'running', text: `${step} · ${durationText(a.elapsedSec)}${last}`, quiet: false, step };
  }
  if (awaitedHelpers(a)) return { state: 'coding', text: atWork(awaitedHelpers(a)), quiet: false };
  if (a.state === 'waiting-on-owner') return { state: 'waiting', text: `Waiting on you · ${durationText(a.elapsedSec)}`, quiet: false };
  if (a.state === 'idle') return { state: 'quiet', text: `Quiet · ${durationText(a.elapsedSec)}`, quiet: a.elapsedSec * 1000 >= QUIET_AFTER_MS };
  const helpers = a.helpers ?? 0;
  return { state: 'coding', text: helpers > 0 ? `Your agent is coding with ${helpers} helper${helpers === 1 ? '' : 's'}` : 'Your agent is coding', quiet: false };
}

/**
 * How what the owner sends now reaches the main agent, for a page that says so:
 * - `listening`: a wait listens (listening.mts) and hands it over as it is sent;
 * - `prompt`: the agent waits on the owner at a prompt (`what`, waitWhat's words; `chat` when it is answered in chat), and
 *   nothing reaches it before that answer;
 * - `busy`: a PixelRiver watch runs (listening.mts watchAlive: Claude Code's monitor) and the agent is in a turn: the
 *   watch's line reaches it when the step it is on ends (a host hands its agent nothing in the middle of a step: neither a
 *   notification nor the owner's own chat message). `stepSec` is how long it has been on that step (since the last hook
 *   event). A turn an Esc ended fires no Stop, so it reads as a long step too, and the watch's line wakes it;
 * - `waking`: a watch runs and the turn has ended (the session's own gate may run): the watch's line wakes it;
 * - `away`: no watch (another host, a closed session): nothing reaches it until the owner tells it in its chat.
 */
export type Reach =
  | { how: 'listening' }
  | { how: 'prompt'; what: string; chat: boolean }
  | { how: 'busy'; stepSec: number }
  | { how: 'waking' }
  | { how: 'away' };

/** How the owner's notes reach the agent now (Reach), from whether a wait listens, whether a watch runs, and readActivity. */
export function reachOf({ listening, watch, activity: a, now }: { listening: boolean; watch: boolean; activity: ActivityView | null; now?: Date | number }): Reach {
  if (listening) return { how: 'listening' };
  if (a?.state === 'waiting-on-owner' && a.wait) return { how: 'prompt', what: waitWhat(a), chat: chatWait(a) };
  if (!watch) return { how: 'away' };
  const inTurn = a !== null && (a.state === 'coding' || a.state === 'running' || (a.state === 'idle' && (a.stale === 'coding' || a.stale === 'running')));
  if (!a || !inTurn) return { how: 'waking' };
  return { how: 'busy', stepSec: Math.max(0, Math.round((nowMs(now) - Date.parse(a.at)) / 1000)) };
}

function writeTimes(root: string, times: Times) {
  try {
    const kept = Object.entries(times).sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at)).slice(0, MAX_TIMES);
    const file = path.join(root, TIMES_FILE);
    if (linkBelowScratch(file)) return; // never written through a linked folder
    writeJsonAtomic(file, Object.fromEntries(kept));
  } catch {
    // an estimate is a nicety
  }
}

/** The durations file's entries that read. */
function timesFrom(v: Record<string, unknown> | null): Times {
  const out: Times = {};
  for (const [k, e] of Object.entries(v ?? {})) if (isRecord(e) && typeof e.sec === 'number' && Number.isFinite(e.sec) && isTime(e.at)) out[k] = { sec: e.sec, at: e.at };
  return out;
}

/** A subagent's event: its own tool calls carry an agent id; SubagentStart/SubagentStop are about one. */
const helperId = (payload: Record<string, unknown>) => [payload.agent_id, payload.agent_type].find((v): v is string => typeof v === 'string' && v !== '') ?? null;
const fromSubagent = (payload: Record<string, unknown>) => payload.agent_id !== undefined && payload.agent_id !== null && payload.agent_id !== '';

/** The key of a shell call: the host's tool_use_id, else the command as shown (a host without ids). */
function pendingKey(payload: Record<string, unknown>, label: string) {
  const id = payload.tool_use_id ?? payload.toolUseId;
  return typeof id === 'string' && id ? `id:${id}` : `cmd:${label}`;
}

/** The commands still running in a previous record (a record written before `pending` existed: its one command). */
function pendingOf(prev: ActivityRecord | null): Record<string, Pending> {
  if (prev?.pending) return { ...prev.pending };
  if (prev?.state === 'running' && typeof prev.command === 'string') {
    return { [`cmd:${prev.command}`]: { command: prev.command, startedAt: prev.startedAt ?? prev.at, ...(prev.etaSec ? { etaSec: prev.etaSec } : {}) } };
  }
  return {};
}

/** The helpers still at work (started within HELPERS_STALE_MS: a SubagentStop no hook saw does not keep one forever). */
function helpersOf(prev: ActivityRecord | null, now: number): Record<string, string> {
  if (!prev?.helpers) return {};
  return Object.fromEntries(Object.entries(prev.helpers).filter(([, at]) => now - Date.parse(at) <= HELPERS_STALE_MS).slice(-MAX_HELPERS));
}

/**
 * The shell call a PostToolUse ends, from the commands still running: `{ key, entry }`, or null (a call whose start no
 * hook saw, or one already superseded).
 */
export function endedCommand(payload: Record<string, unknown>, prev: ActivityRecord | null) {
  if (typeof payload?.tool_name !== 'string' || !SHELL_TOOLS.has(payload.tool_name)) return null;
  const input = isRecord(payload.tool_input) ? payload.tool_input : {};
  const pending = pendingOf(prev);
  const key = pendingKey(payload, commandLabel(input.command));
  return pending[key] ? { key, entry: pending[key] } : null;
}

/**
 * The next activity for a hook event, or null when the event says nothing about the main agent's state (a subagent's
 * event before any state was written; a notification that is no prompt, or a late one). Shell calls are kept apart in
 * `pending` (by tool_use_id, else by command), so parallel calls keep their own start; the state shows the oldest
 * still running (a background call is pending only until its launch returns, and never shows). A failed call ends with
 * its PostToolUseFailure like a result; a call whose end no hook saw (an interrupt, a host with no failure hook) ends at
 * the next turn boundary (UserPromptSubmit, Stop, SessionStart), or once a result came back after it started and the
 * agent moved on (a later PreToolUse, or a second result). A terminal prompt (Notification, a question tool's
 * PreToolUse) waits on the owner and keeps what is pending; the agent's next event of its own ends the wait, and so
 * does an answered MCP form (a helper's prompt: that helper's next event). A subagent's events keep the main state
 * alive (a fresh `at`; `helpers` counts the subagents at work, so waiting on them never reads as idle). `question`: the
 * last question line of the message a Stop ended the turn with. `owed`: the questions an asynchronous question tool
 * asked and the owner has not answered (question-wait.mts owedAnswer). While they are owed and the turn goes on, a
 * record that would read as coding, or as running a command that only sleeps, reads as waiting on the owner's answer,
 * since when they were asked, with the first
 * question (`question`). When the turn ends (a Stop no hook held) the record is the ordinary one of an ended turn,
 * which the owner answers in chat: the question its last message asked, else the first one of the batch.
 */
export function nextActivity(args: {
    event: string; payload?: Record<string, unknown>; result?: { decision?: unknown } | null; prev: ActivityRecord | null;
    times: Times; now: number; question?: string | null; owed?: { tool: string; since: string; question?: string } | null;
  }): ActivityRecord | null {
  const next = eventActivity(args);
  const owed = args.owed;
  if (!next || !owed) return next;
  const asked = questionText(owed.question);
  const withAsked = (r: ActivityRecord): ActivityRecord => (asked && !r.question ? { ...r, question: asked } : r);
  if (args.event === 'Stop' && args.result?.decision !== 'block') return next.wait ? next : withAsked(next);
  // the card's own PreToolUse already waits on the question: it gains what was asked
  if (next.wait) return chatWait(next) ? withAsked(next) : next;
  // coding, or sleeping (the wait an agent keeps the turn open with): the owner's answer is what is waited on. Any
  // other command shows as running, and the record of an ended turn stays as it is (a helper's late event too)
  const sleeping = next.state === 'running' && PLAIN_SLEEP_RE.test(next.command ?? '');
  if (next.state !== 'coding' && !sleeping) return next;
  const session = payloadSession(args.payload ?? {});
  return withAsked({ ...next, state: 'waiting-on-owner', wait: 'question', tool: owed.tool, startedAt: owed.since, ...(session ? { session } : {}) });
}

/** A command that only sleeps (`sleep 60`, `Start-Sleep -Seconds 60`, `timeout /t 60`): no work is done while it runs. */
const PLAIN_SLEEP_RE = /^(?:sleep|start-sleep|timeout\s+\/t)\s+[^;&|]*$/i;

/** nextActivity before what is owed to an asynchronous question is read in. */
function eventActivity({ event, payload = {}, result = null, prev, times, now, question = null }: {
    event: string; payload?: Record<string, unknown>; result?: { decision?: unknown } | null; prev: ActivityRecord | null;
    times: Times; now: number; question?: string | null;
  }): ActivityRecord | null {
  const at = iso(now);
  const helpers = helpersOf(prev, now);
  let pending = pendingOf(prev);
  const coding = (): ActivityRecord => ({ state: 'coding', startedAt: prev?.state === 'coding' && prev.startedAt ? prev.startedAt : at, at });
  const withHelpers = () => (Object.keys(helpers).length ? { helpers } : {});
  const withPending = () => (Object.keys(pending).length ? { pending } : {});
  // a wait records whose it is, so only that session's own gate reads as what it waits on (readActivity)
  const session = payloadSession(payload);
  const withSession = () => (session ? { session } : {});
  /** The record: the oldest command still running, else `base`; with what is pending and the helpers at work. */
  const build = (base: ActivityRecord): ActivityRecord => {
    // a background call waits only for its launch to return: it never reads as running
    const running = Object.values(pending).filter((p) => !p.background).sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))[0];
    const head: ActivityRecord = running ? { state: 'running', command: running.command, ...(running.about ? { about: running.about } : {}), startedAt: running.startedAt, ...(running.etaSec ? { etaSec: running.etaSec } : {}), at } : base;
    return { ...head, ...withPending(), ...withHelpers() };
  };
  /**
   * Waiting at a terminal prompt: what is pending stays (the call to approve ends with its own result). Null for a
   * shell prompt with no shell call pending: the call it asked about came back already (approved as the notice fired),
   * so the notice is late, not a wait. A helper's prompt (`agent`) names no call of the main agent's.
   */
  const waiting = (wait: Wait, tool: string | null, agent: string | null = null): ActivityRecord | null => {
    const newest = agent ? undefined : Object.values(pending).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))[0];
    // the call that asks is the newest shell call (its PreToolUse ran before the host asked)
    const shellAsk = wait === 'approve' && (tool === null || SHELL_TOOLS.has(tool));
    if (shellAsk && tool !== null && !agent && !newest) return null;
    const command = shellAsk ? newest?.command : undefined;
    const same = prev?.state === 'waiting-on-owner' && prev.wait === wait && (prev.agent ?? null) === agent;
    const shown = command ?? (same ? prev.command : undefined);
    return {
      state: 'waiting-on-owner', wait, ...(shown ? { command: shown } : {}), ...(tool ? { tool } : {}), ...(agent ? { agent } : {}),
      startedAt: same && prev.startedAt ? prev.startedAt : at, at, ...withSession(), ...withPending(), ...withHelpers(),
    };
  };
  const dropOutlived = () => {
    pending = Object.fromEntries(Object.entries(pending).filter(([, p]) => !p.outlived));
  };
  const markOutlived = () => {
    pending = Object.fromEntries(Object.entries(pending).map(([k, p]) => [k, { ...p, outlived: true }]));
  };

  // a prompt waits on the owner whichever agent it stopped (a helper's prompt stops that helper, and often the build)
  if (event === 'Notification') {
    // an answered MCP form: the question it asked no longer waits
    if (promptAnswered(payload)) return prev?.state === 'waiting-on-owner' && prev.wait === 'question' ? build(coding()) : null;
    const w = promptWait(payload);
    const agent = typeof payload.agent_id === 'string' && payload.agent_id ? payload.agent_id : null;
    return w ? waiting(w.wait, w.tool, agent) : null;
  }

  const subagent = event === 'SubagentStart' || event === 'SubagentStop' || fromSubagent(payload);
  if (subagent) {
    const id = helperId(payload);
    if (event === 'SubagentStart' && id) helpers[id] = at;
    else if (event === 'SubagentStop' && id) delete helpers[id];
    if (!prev && event !== 'SubagentStart') return null;
    const { pending: _p, helpers: _h, ...kept } = prev ?? coding();
    if (kept.state === 'running') return build(coding());
    // the helper that waited at a prompt moved on (its next event, or its end): the owner answered
    if (kept.wait && kept.agent && kept.agent === payload.agent_id && event !== 'SubagentStart') return build(coding());
    // what is pending stays: a wait at a terminal prompt keeps the call it waits on (its result ends it and records its
    // duration), and a background call keeps its launch for the prompt that may ask about it
    return { ...kept, at, ...withPending(), ...withHelpers() };
  }

  const input = isRecord(payload.tool_input) ? payload.tool_input : {};
  const tool = typeof payload.tool_name === 'string' ? payload.tool_name : '';
  const shell = SHELL_TOOLS.has(tool);
  switch (event) {
    case 'PreToolUse': {
      dropOutlived();
      // a question card (AskUserQuestion, request_user_input) waits on the owner until its PostToolUse; an asynchronous
      // one (request_user_input_async) until the owner writes (nextActivity's `owed`)
      if (isQuestionToolName(tool)) return waiting('question', tool);
      if (!shell || result?.decision === 'deny') return build(coding());
      const command = commandLabel(input.command);
      if (!command) return build(coding());
      const background = input.run_in_background === true || input.mode === 'async' || input.detach === true;
      const known = times[commandKey(command)];
      const about = stepWords(input.description);
      pending[pendingKey(payload, command)] = { command, ...(about ? { about } : {}), startedAt: at, ...(!background && known?.sec > 0 ? { etaSec: known.sec } : {}), ...(background ? { background: true } : {}) };
      const keep = Object.entries(pending).sort((a, b) => Date.parse(a[1].startedAt) - Date.parse(b[1].startedAt)).slice(-MAX_PENDING);
      pending = Object.fromEntries(keep);
      return build(coding());
    }
    // a failed call (PostToolUseFailure: a command that exits non-zero, a refused fetch) ended like any other
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const ended = endedCommand(payload, prev);
      if (ended) delete pending[ended.key];
      // a result came back: what is still pending started before it (a parallel call, or one whose end no hook saw);
      // after a second result from another tool, one already outlived is taken as ended
      if (!shell) dropOutlived();
      markOutlived();
      return build(coding());
    }
    case 'UserPromptSubmit':
      pending = {};
      return build(coding());
    case 'Stop':
      pending = {};
      // the host names what still runs: with no helper among it, one whose end no hook saw is gone
      if (Array.isArray(payload.background_tasks) && !payload.background_tasks.some((t) => isRecord(t) && HELPER_TASKS.has(t.type)))
        for (const k of Object.keys(helpers)) delete helpers[k];
      // a blocked stop (hands-off: the build goes on) is no end of the turn
      return build(result?.decision === 'block' ? coding() : { state: 'waiting-on-owner', startedAt: at, at, ...(question ? { question } : {}), ...withSession() });
    case 'SessionStart':
      // a compaction goes on from where the session was: one mid-turn is at work, and after the turn (Claude Code
      // compacts an idle session before its prompt cache expires, or the owner's /compact) the record stays as it was
      if (payload.source === 'compact' && prev && prev.state !== 'coding' && prev.state !== 'running') return null;
      pending = {};
      if (payload.source !== 'compact') for (const k of Object.keys(helpers)) delete helpers[k];
      return build(payload.source === 'compact' ? coding() : { state: 'idle', startedAt: at, at });
    default:
      return null;
  }
}

/**
 * The gate start a PreToolUse notes (gate-run.mts noteGateStart): a shell call the guard did not deny whose command
 * starts a gate run, with its session and the helper's agent id (null: the main agent). Null for anything else, and
 * without a session id (the run could not claim it).
 */
function gateStartOf(event: string, payload: Record<string, unknown>, result: { decision?: unknown } | null, session: string | null, now: number) {
  if (event !== 'PreToolUse' || !session || result?.decision === 'deny') return null;
  const tool = typeof payload.tool_name === 'string' ? payload.tool_name : '';
  const input = isRecord(payload.tool_input) ? payload.tool_input : {};
  if (!SHELL_TOOLS.has(tool) || typeof input.command !== 'string') return null;
  const kind = gateKindOf(input.command, { powershell: tool === 'PowerShell' });
  if (!kind) return null;
  const agent = typeof payload.agent_id === 'string' && payload.agent_id ? payload.agent_id : null;
  return { session, agent, kind, at: new Date(now).toISOString() };
}

/** A record without the other session's part. */
function ownPart(r: ActivityRecord): Omit<ActivityRecord, 'side'> {
  const { side: _side, ...own } = r;
  return own;
}

/**
 * Record what the main agent does after a hook event (commands/hook.mts calls it once per dispatched event): writes
 * `.pixelriver/activity.json`, and when a shell command ends, how long it took (the next run's estimate). While a fresh
 * build lease names another session as the driver, this event's session is a side session: its record goes to `side`,
 * so a side session's stop never turns the driver's "running the gate" into "waiting on you". Best effort.
 * `question`: a Stop's last question line (commands/hook.mts reads it from the message the turn ended with).
 * @returns what was written
 */
export function noteActivity(root: string, { event, payload = {}, result = null, now, question = null }: {
    event: string; payload?: Record<string, unknown>; result?: { decision?: unknown } | null; now?: Date | number; question?: string | null;
  }): ActivityRecord | null {
  try {
    const t = nowMs(now);
    const times = timesFrom(readJson(path.join(root, TIMES_FILE)));
    const session = payloadSession(payload);
    // the lease's holder drives the build: another session's events never change its state
    const lease = session ? leaseState(root, { now: new Date(t) }) : null;
    const holderAt: unknown = lease?.lease?.at;
    const aside = Boolean(session && lease?.fresh && typeof lease.holder === 'string' && lease.holder !== session);
    const asked = questionText(question);
    // the session's questions an asynchronous question tool asked and nobody answered yet (the dispatcher keeps them
    // before it calls this)
    const owed = owedAnswer(root, payload, new Date(t));
    /** The record this event makes of the file as read, with this session's part of what was read; null for no change. */
    const make = (prev: ActivityRecord | null): { record: ActivityRecord; own: ActivityRecord | null } | null => {
      const sidePrev = prev?.side && prev.side.session === session ? prev.side : null;
      const own = aside ? sidePrev : prev ? ownPart(prev) : null;
      const next = nextActivity({ event, payload, result, prev: own, times, now: t, question: asked, owed });
      if (!next) return null;
      if (aside && session) {
        // no record of the driver yet: it was last seen at its lease's time
        const base: ActivityRecord = prev ? ownPart(prev) : { state: 'coding', startedAt: isTime(holderAt) ? holderAt : iso(t), at: isTime(holderAt) ? holderAt : iso(t) };
        return { record: { ...base, side: { ...ownPart(next), session } }, own };
      }
      // another session's prompt stays shown until that session moves on or goes quiet
      const keep = prev?.side && prev.side.session !== session && t - Date.parse(prev.side.at) <= RUNNING_STALE_MS ? prev.side : null;
      return { record: { ...ownPart(next), ...(keep ? { side: keep } : {}) }, own };
    };
    const prev = readRaw(root);
    let made = make(prev);
    const start = gateStartOf(event, payload, result, session, t);
    if (!made && !start) return null;
    // a linked .pixelriver (or a linked file in it) is never written through
    ensureScratch(root, { noLinks: true });
    // whose shell call starts a gate (any agent's, a helper's too): the run claims it, so its record names the helper
    if (start && !linkBelowScratch(path.join(root, GATE_STARTS_FILE))) noteGateStart(root, start);
    if (!made || linkBelowScratch(path.join(root, ACTIVITY_FILE))) return null;
    // a failed call took its time too; an aborted one (is_interrupt) and a background launch say nothing of the next run
    const isResult = event === 'PostToolUse' || event === 'PostToolUseFailure';
    const ended = isResult && !fromSubagent(payload) && payload.is_interrupt !== true ? endedCommand(payload, made.own) : null;
    if (ended && !ended.entry.background) {
      const key = commandKey(ended.entry.command);
      const sec = Math.round((t - Date.parse(ended.entry.startedAt)) / 1000);
      if (key && Number.isFinite(sec) && sec >= 0) writeTimes(root, { ...times, [key]: { sec, at: iso(t) } });
    }
    if (event === 'Notification') {
      // the notice runs in a process of its own, about six seconds into the prompt: when the approved call's result was
      // written since the read above, the record is made again from that one, so a stale read never brings a wait back
      const fresh = readRaw(root);
      if (JSON.stringify(fresh) !== JSON.stringify(prev)) made = make(fresh);
      if (!made) return null;
    }
    writeJsonAtomic(path.join(root, ACTIVITY_FILE), made.record);
    return made.record;
  } catch {
    return null;
  }
}
