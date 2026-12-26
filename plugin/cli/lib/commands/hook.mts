// `pixelriver hook <Event> [--host claude|codex|copilot] [--source <s>]`: the one command every PixelRiver hook runs
// (hooks/hooks.json for Claude Code, which starts node itself, without a shell; hooks/codex-hooks.json for Codex, which
// takes one command line; hooks/copilot-hooks.json).
// It reads the host's JSON payload on stdin, finds the PixelRiver project, logs the run's start and end
// (.pixelriver/hooks/runs.jsonl: a start
// with no end is a run the host cut off at its timeout, an end marked late one whose handler ran past this dispatcher's
// deadline; `pixelriver status` reports both), records the heartbeat (.pixelriver/hooks/heartbeat.json), runs the event's
// handler (cli/lib/hooks/<event>.mts) and prints the result in the host's format (hooks/index.mts). Hosts start it through
// lib/hook-entry.mts, which loads only what a hook needs: it reads project.json with project-root.mts, not project.mts
// (whose budget and wiki code a hook on every tool call does not need).
// A hook must never break or slow a session: outside a PixelRiver project (except a SessionStart in a blank folder, which
// says how to call the CLI where a bare pixelriver may not run it and warns when it runs another PixelRiver copy:
// blankFolderOutput), for an event it does not serve, and on any error or timeout it prints nothing and exits 0. It
// makes no network calls. The only other exit is a handler's explicit TaskCompleted refusal under Claude Code (exit 2,
// the reason on stderr), which is how that host reads a refusal.
// One deadline per event, counted from the start of the process, bounds the stdin read, the handler and the process
// itself: as the hook process, the command writes its answer and ends the process once it is written (or at the
// deadline), so a handler's leftover timer, socket or child process never keeps a host waiting.
// A question tool's PreToolUse (AskUserQuestion, request_user_input, request_user_input_async: the hook files match them
// so a pending question card reads as waiting on the owner) only records the activity: no shell guard runs for it. So
// does the PostToolUse of a notebook, web or MCP tool (the hook files match them so the owner's approval of one ends its
// wait), and a SessionStart is recorded before its handler when a prompt was left waiting. Before any of that, on
// every event, the questions an asynchronous question tool asked are kept (question-wait.mts): its result is only an
// acknowledgement, so the agent is told the answers are owed, and told again with the owner's first message since.
import { readProject } from '../project-root.mts';
import { grantedProject } from '../machine-record.mts';
import { noteActivity, promptHeld } from '../activity.mts';
import { HANDLER_FILES, MAX_PAYLOAD_BYTES, capFor, detectHookHost, formatHookOutput, hookRunEnded, hookRunStarted, normalizeEvent, normalizePayload, projectRootFor, writeHeartbeat } from '../hooks/index.mts';
import { isQuestionToolName } from '../owner-words.mts';
import { endQuestionTurn, noteQuestionWait } from '../question-wait.mts';
import type { HookOutput, HookResult } from '../hooks/index.mts';
import type { CommandContext } from './index.mts';

/**
 * How long a hook may take in all, counted from the start of the process (node start-up and the stdin read
 * included). Far under the timeouts the hook files give (SessionStart 20 s, the hooks that guard or hold 30 s, the ones
 * that only note what a call did 10-15 s): the host counts from before node starts, which on a busy machine took longer
 * than the hook itself. A hook ends in a fraction
 * of a second on an idle machine; the room is for a machine busy with gates and browsers, where node alone can take
 * several seconds to start and a host that cuts a hook off runs the tool without its guards. A call that is over waits
 * for its PostToolUse, which guards nothing, so that one gets less.
 */
export const HOOK_DEADLINE_MS: Readonly<Record<string, number> & { default: number }> = Object.freeze({ SessionStart: 8000, PostToolUse: 8000, PostToolUseFailure: 8000, Notification: 8000, default: 13000 });
/** How long to wait for the payload on stdin at most (hosts write it and close the pipe at once). */
export const STDIN_TIMEOUT_MS = 2000;
/** The tools whose PostToolUse only records the activity: the hook files' second PostToolUse matcher, the same pattern. */
export const RECORD_ONLY_RESULT_RE = /^(?:NotebookEdit|WebFetch|WebSearch|mcp__.*)$/;
/** Kept back from the deadline for formatting and writing the answer. */
const WRITE_RESERVE_MS = 150;
/** The longest wait for the answer to reach the host before the process ends anyway. */
export const FLUSH_WAIT_MS = 500;

export const deadlineFor = (event: string | null): number => (event && event !== 'default' && Object.hasOwn(HOOK_DEADLINE_MS, event) ? HOOK_DEADLINE_MS[event] : HOOK_DEADLINE_MS.default);

/** A readable stream as far as reading stdin needs it. */
type InStream = {
  isTTY?: boolean; on(event: string, listener: (chunk: unknown) => void): unknown;
  removeListener?(event: string, listener: (chunk: unknown) => void): unknown; pause?(): unknown; resume?(): unknown; destroy?(): unknown;
};
const isInStream = (v: unknown): v is InStream => typeof v === 'object' && v !== null && typeof Reflect.get(v, 'on') === 'function';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The whole of `stream` as text, or what arrived before `timeoutMs` (a TTY is not read). At most `maxBytes` (then '').
 * @param stream a readable stream, or a string (tests)
 */
export function readStdin(stream: unknown, { timeoutMs = STDIN_TIMEOUT_MS, maxBytes = MAX_PAYLOAD_BYTES }: { timeoutMs?: number; maxBytes?: number } = {}): Promise<string> {
  if (typeof stream === 'string') return Promise.resolve(stream);
  if (!isInStream(stream) || stream.isTTY) return Promise.resolve('');
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (text: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream.removeListener?.('data', onData);
      stream.removeListener?.('end', onEnd);
      stream.removeListener?.('error', onEnd);
      stream.pause?.();
      resolve(text);
    };
    const onData = (chunk: unknown) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      size += buf.length;
      if (size > maxBytes) return finish('');
      chunks.push(buf);
    };
    const onEnd = () => finish(Buffer.concat(chunks).toString('utf8'));
    // a referenced timer: the read ends at the limit even when nothing else keeps the process running
    const timer = setTimeout(() => {
      onEnd();
      stream.destroy?.(); // an open pipe must not keep the hook process alive
    }, timeoutMs);
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onEnd);
    stream.resume?.();
  });
}

/** Parsed JSON object, or {} for anything else. */
function parsePayload(text: string): Record<string, unknown> {
  try {
    const s = String(text ?? '');
    const v: unknown = JSON.parse(s.charCodeAt(0) === 0xfeff ? s.slice(1) : s); // a byte-order mark from a PowerShell pipe
    return isRecord(v) ? v : {};
  } catch {
    return {};
  }
}

/** What a handler gets. */
type HookContext = {
  event: string; host: string; payload: Record<string, unknown>; raw: Record<string, unknown>; root: string; project: unknown;
  now: Date; deadline: number; env: Record<string, string | undefined>; cwd: string; deps: HookDeps;
  /** This prompt is the owner's first message since an asynchronous question tool's questions (question-wait.mts): the tool and how many it asked. */
  questionReply?: { tool: string; count: number };
};
type Handler = (ctx: HookContext) => unknown;
/** A function value as a handler: it is called with the context alone. */
const asHandler = (f: Function): Handler => (ctx) => Reflect.apply(f, undefined, [ctx]);

/**
 * The event's handler: an injected one (tests), else `export async function handle` of cli/lib/hooks/<file>. A missing
 * or broken module is no handler (tracks add handlers independently).
 */
async function loadHandler(event: string, injected: Record<string, unknown> | undefined): Promise<Handler | null> {
  if (injected && Object.hasOwn(injected, event)) {
    const f = injected[event];
    return typeof f === 'function' ? asHandler(f) : null;
  }
  try {
    const mod: unknown = await import(new URL(`../hooks/${HANDLER_FILES[event]}`, import.meta.url).href);
    const handle = isRecord(mod) ? mod.handle : undefined;
    return typeof handle === 'function' ? asHandler(handle) : null;
  } catch {
    return null;
  }
}

/**
 * The handler's answer, or null when it throws (`onError` hears why) or runs past `ms` (`onError` hears that, with
 * `late` set: its answer is dropped, so its guards are skipped).
 */
async function settle(fn: () => unknown, ms: number, onError: (why: string, late?: boolean) => void = () => {}): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      onError(`the handler ran past the deadline (${ms} ms)`, true);
      resolve(null);
    }, ms); // cleared as soon as the handler answers
  });
  const failed = (err: unknown) => {
    onError(err instanceof Error ? err.message : String(err));
    return null;
  };
  try {
    return await Promise.race([Promise.resolve().then(fn).catch(failed), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** A handler's answer in the shape formatHookOutput reads (its known fields, each of its own type). */
function hookResultOf(v: unknown): HookResult | null {
  if (!isRecord(v)) return null;
  const out: HookResult = {};
  if (v.decision === 'deny' || v.decision === 'block' || v.decision === 'allow') out.decision = v.decision;
  if (typeof v.context === 'string') out.context = v.context;
  if (typeof v.reason === 'string') out.reason = v.reason;
  if (typeof v.continue === 'string') out.continue = v.continue;
  if (typeof v.systemMessage === 'string') out.systemMessage = v.systemMessage;
  return out;
}

/** A writable stream as the hook process writes its answer: with a callback once the text is handed on. */
type OutStream = { write(s: string, cb?: (err?: Error | null) => void): unknown };
type HookDeps = {
  handlers?: Record<string, unknown>; now?: Date; timeoutMs?: number; deadlineMs?: number;
  exit?: (code: number) => void; startedAt?: number;
} & Record<string, unknown>;
type HookCtx = CommandContext & { stdout: OutStream; stderr: OutStream; env?: Record<string, string | undefined>; stdin?: unknown; deps?: HookDeps };
type Owner = { startedAt: number; exit: (code: number) => void };

/**
 * The hook process's own clock and exit, when this command writes to the process's stdout (the hook as hosts run it;
 * tests pass their own stdout, or a fake `deps.exit`): the deadline then counts from the process start.
 */
function processOwner(ctx: HookCtx): Owner | null {
  const deps = ctx.deps ?? {};
  if (typeof deps.exit === 'function') return { startedAt: deps.startedAt ?? Date.now(), exit: deps.exit };
  if (ctx.stdout !== process.stdout) return null;
  return { startedAt: performance.timeOrigin, exit: (code) => process.exit(code) };
}

export async function run(ctx: HookCtx) {
  const owner = processOwner(ctx);
  const event = normalizeEvent(ctx.argv?.[0]);
  const deadline = (owner?.startedAt ?? Date.now()) + (ctx.deps?.deadlineMs ?? deadlineFor(event));
  // a safety net for a wait outside the handler's limit (a handler module that never finishes loading): end silently
  const guard = owner ? setTimeout(() => owner.exit(0), Math.max(0, deadline - Date.now()) + FLUSH_WAIT_MS) : null;
  guard?.unref?.();
  let out: HookOutput;
  try {
    out = await dispatch(ctx, event, deadline);
  } catch {
    out = { stdout: '', stderr: '', exitCode: 0 };
  }
  if (!owner) {
    if (out.stderr) ctx.stderr.write(out.stderr);
    if (!out.stdout) return { data: null, silent: true, exitCode: out.exitCode };
    return { data: null, text: out.stdout, textOnly: true, exitCode: out.exitCode };
  }
  if (guard) clearTimeout(guard);
  endProcess(ctx, out, owner);
  return { data: null, silent: true, exitCode: out.exitCode };
}

/** Write the answer, then end the process once stdout and stderr have taken it (or after FLUSH_WAIT_MS). */
function endProcess(ctx: HookCtx, { stdout, stderr, exitCode }: HookOutput, owner: Owner) {
  let pending = 1;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    owner.exit(exitCode);
  };
  const settled = () => {
    if (--pending === 0) end();
  };
  setTimeout(end, FLUSH_WAIT_MS).unref?.();
  const writes: Array<[OutStream, string]> = [[ctx.stdout, stdout], [ctx.stderr, stderr]];
  for (const [stream, text] of writes) {
    if (!text) continue;
    pending += 1;
    try {
      stream.write(text, settled);
    } catch {
      settled();
    }
  }
  settled();
}

/**
 * The last question line of the message a turn ended with (stop.mts lastAssistant: the payload's message, else the
 * transcript's tail), or null: what the owner's "answer" row shows. Loaded only for a Stop.
 */
async function stopQuestion(payload: Record<string, unknown>): Promise<string | null> {
  try {
    const [{ lastAssistant }, { questionLines }] = await Promise.all([import('../hooks/stop.mts'), import('../owner-words.mts')]);
    const last = lastAssistant(payload);
    const line: unknown = last ? questionLines(last.text).at(-1) : undefined;
    return typeof line === 'string' && line.trim() ? line : null;
  } catch {
    return null; // no question is known: the row says the agent waits for a reply
  }
}

/**
 * `lead` before a handler's context, within the event's cap: when both do not fit, the handler's text is cut in its
 * middle, so its last line (the line a handler keeps for the end, such as the owner's waiting requests) stays whole.
 */
export function leadContext(lead: string, rest: string | undefined, cap: number): string {
  if (!rest?.trim()) return lead;
  if (lead.length + 1 + rest.length <= cap) return `${lead}\n${rest}`;
  const at = rest.lastIndexOf('\n');
  const last = at >= 0 ? rest.slice(at) : '';
  const room = cap - lead.length - 2 - last.length;
  return room > 0 ? `${lead}\n${rest.slice(0, Math.min(room, at >= 0 ? at : room))}…${last}` : `${lead}\n${rest}`;
}

/** What the hook prints: `{ stdout, stderr, exitCode }` in the host's format, all empty when it stays silent. */
async function dispatch(ctx: HookCtx, event: string | null, deadline: number): Promise<HookOutput> {
  const none = { stdout: '', stderr: '', exitCode: 0 };
  if (!event || ctx.argv.length !== 1) return none;
  const env = ctx.env ?? process.env;
  const deps: HookDeps = ctx.deps ?? {};
  const left = () => Math.max(0, deadline - Date.now() - WRITE_RESERVE_MS);
  const raw = parsePayload(await readStdin(ctx.stdin ?? process.stdin, { timeoutMs: Math.min(STDIN_TIMEOUT_MS, left()) }));
  const host = detectHookHost({ flag: ctx.flags.host, env, payload: raw });
  const payload = normalizePayload(raw, { source: typeof ctx.flags.source === 'string' ? ctx.flags.source : undefined });
  const root = projectRootFor(payload, { env, cwd: ctx.cwd });
  if (!root) return event === 'SessionStart' ? blankFolderOutput(ctx, { host, payload, env, deps, ms: deps.timeoutMs ?? left() }) : none;
  const now = deps.now ?? new Date();
  // the run log (.pixelriver/hooks/runs.jsonl), on the real clock: a start with no end is a run the host cut off
  const logged = hookRunStarted(root, { event });
  let error: string | null = null;
  let late = false;
  const onError = (why: string, past = false) => {
    error = why;
    late ||= past;
  };
  try {
    return await dispatchIn(root, { ctx, event, host, payload, raw, env, deps, now, deadline, onError });
  } finally {
    hookRunEnded(root, logged, { error, late }); // a late run counts as cut off in pixelriver status
  }
}

/**
 * A SessionStart outside any PixelRiver project: in a blank folder (where a new game starts) the CLI line (none for
 * Claude Code outside Windows) and the warning when a bare pixelriver runs another PixelRiver copy (session-start.mts
 * blankFolderStart); silent elsewhere, when neither applies, and on any error.
 */
async function blankFolderOutput(ctx: HookCtx, { host, payload, env, deps, ms }: { host: string; payload: Record<string, unknown>; env: Record<string, string | undefined>; deps: HookDeps; ms: number }): Promise<HookOutput> {
  const cwd = typeof payload.cwd === 'string' && payload.cwd.trim() ? payload.cwd : ctx.cwd;
  const said = await settle(async () => (await import('../hooks/session-start.mts')).blankFolderStart({ host, cwd, env, deps }), ms);
  return formatHookOutput({ host, event: 'SessionStart', result: hookResultOf(said) });
}

/** The dispatch once the project is known: the heartbeat, the handler and the activity record. */
async function dispatchIn(root: string, { ctx, event, host, payload, raw, env, deps, now, deadline, onError }: {
    ctx: HookCtx; event: string; host: string; payload: Record<string, unknown>; raw: Record<string, unknown>;
    env: Record<string, string | undefined>; deps: HookDeps; now: Date; deadline: number; onError: (why: string, late?: boolean) => void;
  }): Promise<HookOutput> {
  const none = { stdout: '', stderr: '', exitCode: 0 };
  const left = () => Math.max(0, deadline - Date.now() - WRITE_RESERVE_MS);
  // work starts again: a stretch nobody worked (an hour or more with no sign of work) leaves the budget clock, read
  // before this run's heartbeat reads as work (project.mts loads the YAML parser: only for these events)
  let idle = 0;
  if (event === 'SessionStart' || event === 'UserPromptSubmit') {
    try {
      idle = (await import('../project.mts')).leaveOutIdle(root, { now });
    } catch {
      // a held lock or an unreadable project: the clock stays as it was
    }
  }
  // the agent hears what left the clock, so a usage-limit halt in that stretch is not paused a second time
  const idleLine = idle > 0 ? `budget: ${idle} min with no sign of work left out of the clock (budget.pauses "nobody at work"); a usage-limit halt in that stretch is out already: do not pause it again` : null;
  await writeHeartbeat(root, { event, host, now, source: payload.source, session: payload.session_id });
  const tool = typeof payload.tool_name === 'string' ? payload.tool_name : '';
  // the questions an asynchronous question tool asked (question-wait.mts), kept before anything reads the activity: a
  // Stop is the Stop handler's to hold, and a turn's end is reported below once no handler held it
  const asked = event === 'Stop' ? null : noteQuestionWait(root, { event, payload, now });
  const said = (result: HookResult | null): HookResult | null => {
    const r = idleLine ? { ...(result ?? {}), context: leadContext(idleLine, result?.context, capFor(event)) } : result;
    return asked?.context ? { ...(r ?? {}), context: leadContext(asked.context, r?.context, capFor(event)) } : r;
  };
  // a question card waits on the owner: recorded, and no shell guard is asked about it; a notebook, web or MCP tool's
  // result (the hook files' anchored PostToolUse matcher) only ends a wait at its prompt: the edit handler never runs for it
  if ((event === 'PreToolUse' && isQuestionToolName(tool)) || (event === 'PostToolUse' && RECORD_ONLY_RESULT_RE.test(tool))) {
    noteActivity(root, { event, payload, now });
    return formatHookOutput({ host, event, result: said(null) });
  }
  // a new session's start ends a prompt the previous one left: recorded before the handler tells the agent the owner's turn
  const early = event === 'SessionStart' && promptHeld(root);
  if (early) noteActivity(root, { event, payload, now });
  const handle = await loadHandler(event, deps.handlers);
  if (!handle) return formatHookOutput({ host, event, result: said(null) });
  let project: unknown = null;
  try {
    // as the user's yes on this machine stands: a hands-off build or keep-going that a cloned or copied project.json
    // names, and nobody confirmed here, is unset for every handler (machine-record.mts grantedProject)
    project = grantedProject(root, readProject(root), { env });
  } catch {
    // an unreadable project.json: handlers get null
  }
  // `deadline` (epoch ms): when the dispatcher stops waiting for the handler
  const hctx: HookContext = { event, host, payload, raw, root, project, now, deadline: deadline - WRITE_RESERVE_MS, env, cwd: ctx.cwd, deps, ...(asked?.reply ? { questionReply: asked.reply } : {}) };
  // what the question wait says leads: the event's cap cuts the end of the text, never this
  const result = said(hookResultOf(await settle(() => handle(hctx), deps.timeoutMs ?? left(), onError)));
  // a turn that ended (a Stop no handler held): questions the owner replied to are read, and no longer waited on
  if (event === 'Stop' && result?.decision !== 'block') endQuestionTurn(root, payload, now);
  // a turn that ended (a Stop the handler did not hold): the question it ended with, for the owner's row
  const question = event === 'Stop' && result?.decision !== 'block' ? await stopQuestion(payload) : null;
  if (!early) noteActivity(root, { event, payload, result, now, question }); // .pixelriver/activity.json: what the main agent is doing (activity.mts)
  return formatHookOutput({ host, event, result });
}
