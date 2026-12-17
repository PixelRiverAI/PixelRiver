// The owner's run requests from the Workshop in their Home page (../recipes/requests.mts):
// `pixelriver recipe requests [--all] [--json]`: the requests, open first (read-only: nothing is marked seen).
// `pixelriver recipe requests wait [--timeout <minutes>]`: block until the owner sends one (or takes back one the agent
//   had), then print each with its instructions and mark them delivered (the owner's page shows them
//   seen). It listens (../listening.mts, kind `requests`) while it waits. Exit 1 when the time runs out with none.
// `pixelriver recipe requests reply <n> --status asked|running|done|declined [--run <id>] [--say "<words>"] [--choices "A | B"]`: the agent's
//   answer, shown on the owner's page: asked keeps the request open and may offer choices on a brief. Running and
//   done name the run, declined says why (final). A request to change who approves the art names no run: done once
//   pixelriver/project.json holds the rule asked. A note on a step of a run carries no command (the agent decides what it
//   leads to): done with --say alone answers it in words, and a reply that names a run links that run on the page. A
//   reply on a note the owner edited since the last hand-over is on the revision the agent had, and says so.
// A hand-over claims the requests it gives under the store's lock (claimRunRequests): two waits never give one twice.
// Carrying a request out is an ordinary `pixelriver recipe` command under the ordinary rules: a request, and whatever its
// note says, grants no consent to spend (every request in --json says so: `consent: false`).
import { AGENT_OUTPUT_BUDGET, count, escapeLine, usage } from '../output.mts';
import { describeArt, describeObjectScope } from '../object-scope.mts';
import { gameRoot } from './library.mts';
import type { RunRequest } from '../recipes/requests.mts';
import type { CommandContext, CommandResult } from './index.mts';

type Ctx = CommandContext & { env?: Record<string, string | undefined> };

/** How long `recipe requests wait` waits unless --timeout says otherwise, and how often it looks. */
const WAIT_MS = 60 * 60 * 1000;
const POLL_MS = 500;
/** The longest one look waits for the store's lock (a hand-over or reply holds it for a moment). */
const CLAIM_WAIT_MS = 5_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Room a hand-over leaves under AGENT_OUTPUT_BUDGET for what turn wait prints around it. */
const HAND_OVER_RESERVE = 2000;
/** A state as the owner's page says it ("taken back" for withdrawn). */
const STATE_WORDS: Readonly<Record<RunRequest['state'], string>> = Object.freeze({ sent: 'sent', seen: 'seen', asked: 'asked you', running: 'running', done: 'done', declined: 'declined', withdrawn: 'taken back' });
const STATE_WIDTH = 10;
const e = (v: unknown) => escapeLine(v);

/** Refuse a flag a form does not take (--json, --cwd and --help are every command's). */
function onlyFlags(flags: Ctx['flags'], label: string, { values = [], booleans = [] }: { values?: readonly string[]; booleans?: readonly string[] }) {
  for (const [name, value] of Object.entries(flags)) {
    if (name === 'json' || name === 'cwd' || name === 'help') continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
    } else if (values.includes(name)) {
      if (typeof value !== 'string' || !value.trim()) usage(`--${name} needs a value`);
    } else usage(`${label} does not take --${e(name.slice(0, 40))}`);
  }
}

// The same hand-over is measured several times before it fits. Read each scoped request's impact once,
// and use that description for the delivered text and JSON. Listing history needs only the original scope.
function handOverImpact(root: string) {
  const byRequest = new Map<number, string>();
  return (r: RunRequest) => {
    if ((!r.objectScope && !r.artRefs) || r.withdrawnAt) return undefined;
    const known = byRequest.get(r.n);
    if (known !== undefined) return known;
    const impact = [r.objectScope && describeObjectScope(root, r.objectScope), r.artRefs && describeArt(root, r.artRefs)].filter(Boolean).join(' ');
    byRequest.set(r.n, impact);
    return impact;
  };
}

/** A request as --json gives it: the store's record, its state, the command that carries it out, and that it is no consent to spend. */
async function requestData(r: RunRequest, impact?: string) {
  const { briefNext, hasCommand, NOTE_FRAME, NOTE_MARKED, noteMoment, notePicturePath, requestCommand } = await import('../recipes/requests.mts');
  return {
    n: r.n, state: r.state, kind: r.kind, recipe: r.recipe, run: r.run, step: r.step, preset: r.preset, aspect: r.aspect, stopAt: r.stopAt, name: r.name, inputs: r.inputs, set: r.set,
    variants: r.variants, take: r.take, input: r.input, note: r.note, sentAt: r.sentAt, thread: r.thread, delivered: r.delivered?.at ?? null,
    // An edit to a note or a choice on a brief advances its revision. Each reply keeps the revision it answers.
    rev: r.rev ?? 1, editedAt: r.editedAt ?? null,
    // a request to change who approves the art: the rule asked (null on every other kind)
    approval: r.approval ?? null,
    // a note: its name, stage and points, and its pictures' paths (no command: the agent decides what follows)
    ...(r.noted ? { noted: { name: r.noted.name, stage: r.noted.stage, ...noteMoment(r.noted), points: r.noted.points, frame: r.noted.clean ? notePicturePath(r.n, NOTE_FRAME) : null, marked: r.noted.marked ? notePicturePath(r.n, NOTE_MARKED) : null } } : {}),
    // a new run that starts part way: what it brings; the owner's references and the look to match (files to read)
    ...(r.bring ? { bring: r.bring } : {}), ...(r.refs?.length ? { refs: r.refs } : {}), ...(r.like ? { like: r.like } : {}),
    ...(r.objectScope ? { objectScope: r.objectScope } : {}), ...(impact ? { impact } : {}),
    ...(r.artRefs ? { artRefs: r.artRefs } : {}),
    ...(r.withdrawnAt ? { withdrawnAt: r.withdrawnAt } : {}), ...(r.state !== 'withdrawn' && hasCommand(r) ? { command: requestCommand(r) } : {}),
    ...(r.kind === 'brief' && (r.state === 'sent' || r.state === 'seen') ? { next: briefNext(r) } : {}),
    // whatever the request or its note says: a run that can spend starts only on the owner's word in chat
    consent: false,
  };
}

/**
 * Whether the game has no art approval rule a run would pass, as recipe run's door reads it (no rule, or one that does
 * not read, and no hands-off build that needs none): a hand-over then says to ask the owner first. A project.json that
 * does not read at all is the command's own refusal to say.
 */
async function ruleUnset(root: string, env: Record<string, string | undefined>): Promise<boolean> {
  const { approvalSetting } = await import('../recipes/approval.mts');
  const s = approvalSetting(root, env);
  return !('unreadable' in s) && (s.problem !== null || (s.rule === null && s.handsOff === null));
}

/** `pixelriver recipe requests …`: list, wait or reply. */
export async function run(ctx: Ctx): Promise<CommandResult> {
  const [sub, ...rest] = ctx.argv;
  if (sub === 'wait') return waitForm({ ...ctx, argv: rest });
  if (sub === 'reply') return replyForm({ ...ctx, argv: rest });
  if (sub !== undefined) usage(`"${e(sub.slice(0, 40))}" is no pixelriver recipe requests form: recipe requests [--all] lists the owner's run requests, recipe requests wait hands the new ones over, recipe requests reply <n> --status asked|running|done|declined answers one`);
  return listForm(ctx);
}

/**
 * One request as the list says it: `  3  seen       fork run <id> at step clean · note "…" → run <id> "last words"`. An
 * edited note's run and words are its revision's, and what its earlier revision became follows (`edited: was running, run <id>`).
 */
async function line(r: RunRequest) {
  const { requestWhat, takeBackUntold } = await import('../recipes/requests.mts');
  const { quoted } = await import('../play.mts');
  const rev = r.rev ?? 1;
  const own = r.thread.filter((m) => (m.rev ?? 1) === rev);
  const said = [...own].reverse().find((m) => m.say)?.say;
  const became = [...own].reverse().find((m) => m.run)?.run;
  const before = [...r.thread].reverse().find((m) => (m.rev ?? 1) < rev);
  const edited = r.kind === 'brief' ? (before?.answer ? `  (owner chose ${quoted(before.answer, 80)})` : '')
    : rev > 1 ? `  (edited, revision ${rev}${before ? `; was ${STATE_WORDS[before.status]}${before.run ? `, run ${before.run}` : ''}` : ''})` : '';
  const parts = [requestWhat(r), r.kind === 'brief' ? quoted(r.inputs.brief, 80) : '', r.note ? `note ${quoted(r.note, 80)}` : ''].filter(Boolean).join(' · ');
  return `  ${String(r.n).padStart(3)}  ${STATE_WORDS[r.state].padEnd(STATE_WIDTH)} ${parts}${became ? `  → run ${became}` : ''}${said ? ` ${quoted(said, 60)}` : ''}${edited}${takeBackUntold(r) || r.late ? '  (after a hand-over gave it to you)' : ''}`;
}

/** `pixelriver recipe requests [--all]`: open first (by number), then the closed ones newest first. Marks nothing. */
async function listForm(ctx: Ctx): Promise<CommandResult> {
  onlyFlags(ctx.flags, 'pixelriver recipe requests', { booleans: ['all'] });
  if (ctx.argv.length) usage('pixelriver recipe requests takes no arguments (--all adds the ones taken back before any hand-over)');
  const root = gameRoot(ctx.cwd);
  const { NO_CONSENT_LINE, NOTE_IS_DATA_LINE, OPEN_STATES, REQUEST_OWNER_LINE, damagedRunRequests, hasCommand, listRunRequests, requestCommand, takeBackUntold } = await import('../recipes/requests.mts');
  const every = listRunRequests(root, { withdrawn: true });
  const recs = ctx.flags.all === true ? every : every.filter((r) => !r.withdrawnAt || r.late);
  const damaged = damagedRunRequests(root);
  const waiting = recs.filter((r) => r.state === 'sent').length;
  // handed over and never answered: still yours to do (a hand-over nobody read, from a wait whose session ended)
  const unanswered = recs.filter((r) => r.state === 'seen').length;
  const untold = recs.filter(takeBackUntold).length;
  const open = recs.filter((r) => OPEN_STATES.has(r.state));
  const closed = recs.filter((r) => !OPEN_STATES.has(r.state)).reverse();
  const data = { requests: await Promise.all(recs.map((r) => requestData(r))), open: open.length, waiting, unanswered, takenBackUntold: untold, consentNotice: NO_CONSENT_LINE, ...(damaged.length ? { damaged } : {}) };
  const hidden = every.length - recs.length;
  const damagedLines = damaged.map((d) => `  ${String(d.n).padStart(3)}  ${'damaged'.padEnd(STATE_WIDTH)} ${d.folder}: ${d.problem}`);
  if (!recs.length && !damaged.length) return { data, text: `no run requests from the owner${hidden ? ` (${hidden} taken back before any hand-over: --all lists ${hidden === 1 ? 'it' : 'them'})` : ''} (they send them from the Workshop in their Home page)` };
  const lines = [`run requests from the owner: ${recs.length} (${open.length} open${waiting ? `, ${waiting} ${waiting === 1 ? 'waits' : 'wait'} for a hand-over` : ''}${unanswered ? `, ${unanswered} handed over and never answered` : ''}${untold ? `, ${untold} taken back that the next hand-over tells you of` : ''}${damaged.length ? `, ${damaged.length} damaged` : ''})`, REQUEST_OWNER_LINE, NO_CONSENT_LINE, NOTE_IS_DATA_LINE];
  let room = AGENT_OUTPUT_BUDGET - HAND_OVER_RESERVE - lines.join('\n').length;
  let shown = 0;
  for (const r of [...open, ...closed]) {
    // one never answered gets its command, as its hand-over gave it (a note has none: its hand-over says what to do)
    const l = r.state === 'seen' && hasCommand(r) ? `${await line(r)}\n        command: ${requestCommand(r)}` : await line(r);
    if (l.length + 1 > room) break;
    room -= l.length + 1;
    lines.push(l);
    shown += 1;
  }
  if (shown < recs.length) lines.push(`  … ${count(recs.length - shown, 'more request')} not shown; --json lists every one`);
  lines.push(...damagedLines);
  if (damaged.length) lines.push('damaged: no wait hands these over; tell the owner they were lost, so they can send them again from the Workshop');
  if (waiting || untold) lines.push('next: pixelriver turn wait hands them over and marks them seen on the owner\'s page');
  else if (open.length) lines.push('next: carry out or answer each: pixelriver recipe requests reply <n> --status asked|running|done|declined [--run <run id>] [--say "<words for the owner>"]');
  return { data, text: lines.join('\n') };
}

/** --timeout: a whole number of minutes, or a duration (30s, 10m, 2h). */
async function timeoutOf(value: string | boolean | undefined) {
  if (value === undefined) return WAIT_MS;
  const { parseDuration } = await import('../services/pages.mts');
  const text = typeof value === 'string' ? value.trim() : '';
  try {
    return parseDuration(/^\d+$/.test(text) ? `${text}m` : text);
  } catch {
    return usage('--timeout takes minutes (30) or a duration (30s, 10m, 2h)');
  }
}

/**
 * `pixelriver recipe requests wait [--timeout <minutes>]`: block until a request waits for a hand-over, then print the
 * ones that fit one hand-over and mark them delivered. Exit 1 when the time runs out with none.
 */
async function waitForm(ctx: Ctx): Promise<CommandResult> {
  onlyFlags(ctx.flags, 'pixelriver recipe requests wait', { values: ['timeout'] });
  if (ctx.argv.length) usage('pixelriver recipe requests wait takes no arguments (--timeout <minutes>: how long it waits; default 60)');
  const timeoutMs = await timeoutOf(ctx.flags.timeout);
  const root = gameRoot(ctx.cwd);
  const env = ctx.env ?? process.env;
  const [store, { touchHome }, { startListening }] = await Promise.all([import('../recipes/requests.mts'), import('../home-link.mts'), import('../listening.mts')]);
  const deadline = Date.now() + timeoutMs;
  // a request that starts a run while the game has no art approval rule: its hand-over says to ask the owner first
  const unset = await ruleUnset(root, env);
  // while it waits it listens for run requests only: Home and the Stop hook still want pixelriver turn wait for the rest
  const listen = startListening(root, 'recipe requests wait', [store.REQUESTS_LISTEN_KIND]);
  let blocked: string | null = null;
  try {
    for (;;) {
      listen.beat();
      touchHome(root, { env });
      // as many as one hand-over shows, claimed under the store's lock: another wait never gives the same ones
      const room = AGENT_OUTPUT_BUDGET - HAND_OVER_RESERVE;
      const impact = handOverImpact(root);
      let waitingNow = 0;
      const fit = (recs: readonly RunRequest[]) => {
        waitingNow = recs.length;
        let k = Math.min(1, recs.length);
        while (k < recs.length && store.runRequestHandOverText(recs.slice(0, k + 1), { ruleUnset: unset, impact }).length <= room) k += 1;
        return recs.slice(0, k);
      };
      // the lock is waited for no longer than the wait has left
      const claim = store.claimRunRequests(root, fit, new Date(), { waitMs: Math.max(1, Math.min(CLAIM_WAIT_MS, deadline - Date.now())) });
      const handed = claim.handed;
      // the lock could not be had while requests wait: never "none yet" for them (the lock is named at the deadline)
      blocked = claim.blocked !== undefined && store.undeliveredRunRequests(root).length ? claim.blocked : null;
      if (handed.length) {
        // the text is made from what was claimed: what the page shows seen was given here
        const text = store.runRequestHandOverText(handed, { ruleUnset: await ruleUnset(root, env), impact });
        const crossed = claim.crossed.map((r) => r.n);
        const left = waitingNow - handed.length;
        const lines = [text];
        if (left) lines.push(`${count(left, 'more run request')} from the owner still ${left === 1 ? 'waits' : 'wait'}: the next pixelriver turn wait hands ${left === 1 ? 'it' : 'them'} over.`);
        if (crossed.length) lines.push(`The owner took run ${crossed.length === 1 ? 'request' : 'requests'} ${crossed.join(', ')} back as this hand-over gave ${crossed.length === 1 ? 'it' : 'them'} to you: leave ${crossed.length === 1 ? 'it' : 'them'} (nothing is asked any more).`);
        const requests = await Promise.all(handed.map((r) => requestData(store.readRunRequest(root, r.n) ?? r, impact(r))));
        const takenBack = handed.filter((r) => r.withdrawnAt).length;
        return { data: { state: 'requests', notice: store.REQUEST_OWNER_LINE, consentNotice: store.NO_CONSENT_LINE, requests, fresh: handed.length - takenBack, takenBack, left, ...(crossed.length ? { crossed } : {}) }, text: lines.join('\n') };
      }
      if (Date.now() >= deadline && blocked !== null) {
        const waiting = store.undeliveredRunRequests(root).length;
        return { data: { state: 'blocked', requests: [], waiting, blocked }, text: `Run requests: ${count(waiting, 'run request')} from the owner ${waiting === 1 ? 'waits' : 'wait'}, but ${blocked}: ${store.REQUEST_LOCK_FIX}. Then run pixelriver turn wait again.`, exitCode: 1 };
      }
      if (Date.now() >= deadline) return { data: { state: 'pending', requests: [] }, text: 'Run requests: none from the owner yet. This wait hears run requests alone, so keep pixelriver turn wait running instead (in the background): it hands them over too, with everything else the owner does in Home, and it is the wait the Stop hook asks for while Home is open.', exitCode: 1 };
      await sleep(Math.min(POLL_MS, Math.max(1, deadline - Date.now())));
    }
  } finally {
    listen.stop();
  }
}

/** Answer a request. Before a brief's run starts, the agent may ask the owner to choose in the Workshop. */
async function replyForm(ctx: Ctx): Promise<CommandResult> {
  onlyFlags(ctx.flags, 'pixelriver recipe requests reply', { values: ['status', 'run', 'say', 'choices'] });
  const form = 'pixelriver recipe requests reply <n> --status asked|running|done|declined [--run <run id>] [--say "<words for the owner>"] [--choices "A | B"]';
  const [nArg, ...extra] = ctx.argv;
  if (nArg === undefined || extra.length) usage(`Usage: ${form}`);
  const n = /^\d{1,4}$/.test(nArg) ? Number(nArg) : 0;
  if (n < 1) usage(`"${e(nArg.slice(0, 20))}" is no request number (pixelriver recipe requests lists them): ${form}`);
  if (typeof ctx.flags.status !== 'string') usage(`a reply needs --status: ${form}`);
  const root = gameRoot(ctx.cwd);
  const store = await import('../recipes/requests.mts');
  const choices = typeof ctx.flags.choices === 'string' ? ctx.flags.choices.split('|').map((s) => s.trim()) : undefined;
  const message = store.writeRunRequestReply(root, n, { status: ctx.flags.status, run: ctx.flags.run, say: ctx.flags.say, choices });
  // writeRunRequestReply threw unless request n read
  const rec = store.readRunRequest(root, n);
  // a request no hand-over gave (as the reply found it under the lock) is printed in full with the reply, as a hand-over
  // would: as read after the reply, so never a revision older than the one the reply is on
  const unhanded = message.unhanded && rec && !rec.withdrawnAt ? { ...rec, delivered: null } : null;
  const what = rec ? store.requestWhat(rec) : `request ${n}`;
  const next = message.status === 'running'
    ? ` Next: once the run has done what was asked, pixelriver recipe requests reply ${n} --status done --say "<what came of it>".`
    : message.choices ? ' The owner can choose in the Workshop. Run pixelriver turn wait to receive their answer. Their choice grants no consent to spend.'
    : message.status === 'asked' && rec?.kind === 'approval' ? ` It stays open: once the owner agrees in chat, set the rule (art.approval.confirmed=true for their own words) and reply ${n} --status done, or decline it.`
    : message.status === 'asked' ? ` It stays open: once the owner answers in chat, carry it out (reply ${n} --status running --run <run id>) or decline it.` : '';
  // a reply on the revision the agent had, while the owner's edit waits for a hand-over (play reply says it the same way)
  const lines = message.editedSince !== undefined
    ? [`Added to run request ${n} on revision ${message.rev ?? 1}, the one you had${message.run ? `, with run ${message.run}` : ''}. The owner edited it since (revision ${message.editedSince}): their page shows the edit as sent until pixelriver turn wait hands it to you; read it then, and reply on it as on a new note.`]
    : [`Added to run request ${n} (${what})${(message.rev ?? 1) > 1 ? ` on revision ${message.rev ?? 1}` : ''}: the owner's page shows "${STATE_WORDS[message.status]}"${message.run ? ` with run ${message.run}` : ''}${message.say ? ' and your words' : ''}.${next}`];
  const impact = handOverImpact(root);
  if (unhanded) lines.push(`No hand-over had given you request ${n} before this reply, so here it is in full${(unhanded.rev ?? 1) > 1 ? ` (revision ${unhanded.rev ?? 1}, edited ${unhanded.editedAt ?? ''})` : ''}:`, store.runRequestHandOverText([unhanded], { ruleUnset: await ruleUnset(root, ctx.env ?? process.env), impact }));
  return { data: { n, state: rec?.state ?? message.status, reply: message, ...(unhanded ? { handedOver: await requestData(unhanded, impact(unhanded)) } : {}) }, text: lines.join('\n') };
}
