// `pixelriver agent start <name> [<name> …] [--notes <file>] [--box <min>] [--role <role>] [--track <t>] [--files <glob,…>]` |
// `pixelriver agent done <name> [<name> …] [--result "<words>"]` | `pixelriver agent done --track <t>` | `pixelriver agent list`: the
// background-agent ledger (.pixelriver/agents.jsonl) that `pixelriver status` reads for its "background:" lines. On Claude Code
// the hooks keep it themselves (agent-auto.mts); these commands name a helper's track, box and notes, or close one the
// host could not. Closing an auditor keeps its done-audit notes as it left them, as the SubagentStop hook does.
import { count, fail, usage } from '../output.mts';
import { findProjectRoot, readProject } from '../project.mts';
import { budgetOf, deriveCaps } from '../budget.mts';
import { AGENT_NAME_RE, LEAD_TRACK, MAX_BOX_MINUTES, TRACKS, TRACK_RE, agentState, amendAgent, finishAgent, inferTrack, ledgerNotesPath, notesInProject, readAgents, startAgent, trackOf } from '../agent-ledger.mts';
import { closeEndedRuns, harvestLate, harvestNotes } from '../agent-auto.mts';
import { AUDIT_STOPS_FILE, keepAuditorNotes } from '../hooks/subagent-stop.mts';
import { errorMessage } from '../guards.mts';
import { toPosix } from '../paths.mts';
import type { CommandContext, CommandResult } from './index.mts';

const str = (flags: CommandContext['flags'], k: string): string | undefined => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]).trim());

function projectRoot(cwd: string) {
  const root = findProjectRoot(cwd);
  try {
    return { root, project: readProject(root) };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err), 1);
  }
}

function checkName(name: string | undefined, sub: string) {
  if (!name) usage(`Usage: pixelriver agent ${sub} <name> [<name> …]${sub === 'start' ? ' [--notes <file>] [--box <min>] [--role <role>] [--track <t>]' : ' [--result "<words>"] (or --track <t>)'}`);
  if (!AGENT_NAME_RE.test(name)) usage(`agent name "${name.slice(0, 40)}": letters, digits, ".", "_" and "-", up to 64 characters (e.g. sprites-chars, critic-r2)`);
}

function trackFlag(flags: CommandContext['flags']) {
  const t = str(flags, 'track');
  if (t === undefined) return null;
  const track = t.toLowerCase();
  if (!TRACK_RE.test(track)) usage(`--track "${t.slice(0, 30)}": a lowercase word (${TRACKS.join(', ')})`);
  return track;
}

/** Several names start at once; --notes may hold {name} (default .pixelriver/notes/<name>.md). */
function runStart({ argv, flags, cwd }: CommandContext) {
  for (const name of argv.length ? argv : ['']) checkName(name, 'start');
  const names = [...new Set(argv)];
  const notesFlag = str(flags, 'notes');
  if (notesFlag !== undefined && !notesFlag) usage('--notes needs a file (a literal {name} is each helper\'s name)');
  if (names.length > 1 && notesFlag && !notesFlag.includes('{name}')) usage(`--notes for ${names.length} helpers needs {name} in it (e.g. --notes .pixelriver/notes/{name}.md), so each writes its own file`);
  const { root, project } = projectRoot(cwd);
  const boxRaw = str(flags, 'box');
  const box = boxRaw === undefined ? deriveCaps(budgetOf(project)).agentMinutes : Number(boxRaw);
  if (!Number.isInteger(box) || box < 1 || box > MAX_BOX_MINUTES) usage(`--box takes whole minutes from 1 to ${MAX_BOX_MINUTES} (default: the budget's agentMinutes)`);
  const role = str(flags, 'role') ?? 'helper';
  const track = trackFlag(flags);
  const filesRaw = str(flags, 'files');
  const files = filesRaw ? filesRaw.split(',').map((f) => f.trim()).filter(Boolean) : null;
  const started = names.map((name) => {
    const notes = ledgerNotesPath(root, cwd, (notesFlag ?? '.pixelriver/notes/{name}.md').split('{name}').join(name));
    // a file outside the project (a workflow's journal in the host's transcript folder) is a pulse only
    const watched = notesInProject(root, notes) ? '' : ' (outside the project: watched for changes only, its lines are never read or harvested)';
    const r = startAgent(root, { name, role, box, notes, track: track ?? inferTrack(name), files });
    const t = trackOf(r.record);
    const verb = r.amended ? 'recorded' : r.restarted ? 'restarted' : 'started';
    return { r, text: `${verb} ${name} (${role}${t !== LEAD_TRACK ? `, ${t} track` : ''}): ${r.record.box}-min box, notes ${r.record.notes}${watched}${files ? `, files ${files.join(', ')}` : ''}` };
  });
  const tail = names.length === 1
    ? `; at box end read the notes and use what they hold; when it reports: pixelriver agent done ${names[0]}`
    : '';
  const text = names.length === 1 ? `${started[0].text}${tail}` : [...started.map((s) => s.text), `at box end read their notes and use what they hold; when one reports: pixelriver agent done <name>`].join('\n');
  return { data: names.length === 1 ? started[0].r.record : { agents: started.map((s) => s.r.record) }, text };
}

/**
 * An auditor this close ended: its done-audit notes as it left them (as the SubagentStop hook keeps them on Claude Code),
 * before the lead writes its own lines into them. The clause the close's line ends with: '' for another helper.
 */
function keptNotes(root: string, run: Parameters<typeof keepAuditorNotes>[1]): string {
  const where = toPosix(AUDIT_STOPS_FILE);
  try {
    const n = keepAuditorNotes(root, run, new Date());
    return n ? `; its audit notes are kept as it left them (${where}), for pixelriver wiki note final` : '';
  } catch (err) {
    return `; its audit notes could not be kept as it left them (${where}: ${errorMessage(err)})`;
  }
}

/** Several names close a whole wave at once (each with the same --result); one unknown name refuses them all. */
function runDone({ argv, flags, cwd }: CommandContext) {
  const track = trackFlag(flags);
  if (!track) {
    checkName(argv[0], 'done');
    for (const name of argv) checkName(name, 'done');
  } else if (argv.length) usage('pixelriver agent done takes names or --track <t>, not both');
  const result = str(flags, 'result') ?? null;
  const { root } = projectRoot(cwd);
  const agents = readAgents(root);
  let names = [...new Set(argv)];
  if (track) {
    names = agents.filter((a) => !a.doneAt && !a.supersededAt && trackOf(a) === track).map((a) => a.name);
    if (!names.length) fail(`no helper of the ${track} track is out (pixelriver agent list shows the ledger); nothing recorded`, 1);
  }
  const known = new Set(agents.map((a) => a.name));
  const missing = names.filter((n) => !known.has(n));
  if (missing.length) fail(`no agent named ${missing.join(', ')} was started here (pixelriver agent list shows the ledger); nothing recorded`, 1);
  const done = names.map((name) => {
    const before = agents.find((a) => a.name === name);
    if (before?.doneAt) {
      // the host closed it already (SubagentStop): the lead's result, and a notes file nothing read yet, still go in
      const late = harvestLate(root, before);
      const now = late ?? before;
      const added = result && result !== now.result ? amendAgent(root, { name, agentId: now.agentId ?? null, result }) : null;
      const rec = added ?? now;
      const n = late?.harvested ?? 0;
      const parts = [`${name} was already done (${rec.doneAt}${rec.doneBy ? `, by the ${rec.doneBy}` : ''})`];
      if (added) parts.push(`result recorded: ${result}`);
      if (n) parts.push(`${count(n, 'report line')} from ${rec.notes} ${n === 1 ? 'is' : 'are'} in the wiki inbox: pixelriver wiki inbox`);
      return { r: { record: rec, already: true }, text: parts.join('; ') };
    }
    const harvested = before && !before.doneAt && before.harvested === undefined ? harvestNotes(root, before) : 0;
    const r = finishAgent(root, name, { result, harvested: harvested || null });
    // the ledger lost the run between the read above and this close (another process rewrote it)
    if (!r) return fail(`no agent named ${name} was started here (pixelriver agent list shows the ledger); nothing recorded`, 1);
    const rec = r.record;
    // a run found by its name always has a readable start; the time it ran is said only when it has one
    const ran = typeof rec.startedAt === 'string' ? ` after ${agentState(root, { ...rec, startedAt: rec.startedAt }).ranMin} of ${rec.box} min` : '';
    const inbox = harvested ? `; ${count(harvested, 'report line')} from ${rec.notes} ${harvested === 1 ? 'is' : 'are'} in the wiki inbox: pixelriver wiki inbox` : '';
    return { r, text: r.already ? `${name} was already done (${rec.doneAt}${rec.doneBy ? `, by the ${rec.doneBy}` : ''})` : `${name} done${ran}${rec.result ? `: ${rec.result}` : ''}${inbox}${keptNotes(root, rec)}` };
  });
  const text = done.map((d) => d.text).join('\n');
  // one name keeps the one-record JSON it always printed
  return { data: done.length === 1 && !track ? done[0].r.record : { agents: done.map((d) => ({ ...d.r.record, already: d.r.already })) }, text };
}

/** Grouped by track when helpers are in more than one. */
function runList({ cwd }: CommandContext) {
  const { root } = projectRoot(cwd);
  const now = new Date();
  // a helper whose transcript ended with its hand-back but whose SubagentStop never came is closed first, never over-box
  closeEndedRuns(root, { now });
  const states = readAgents(root).map((a) => agentState(root, a, now));
  if (!states.length) return { data: { agents: states }, text: 'no background agents recorded (pixelriver agent start <name> records one; on Claude Code the hooks record them)' };
  const tracks = [...new Set(states.map((s) => s.track))];
  const row = (s: (typeof states)[number]) => {
    const by = 'doneBy' in s ? s.doneBy : undefined;
    const closed = by === 'transcript' ? ' (closed from its transcript: it ended with its hand-back, and the host reported no end)' : by ? ` (closed by the ${by})` : '';
    return `${s.state.padEnd(8)} ${s.text}${closed}`;
  };
  if (tracks.length < 2) return { data: { agents: states }, text: states.map(row).join('\n') };
  const lines = [];
  for (const t of tracks) {
    const mine = states.filter((s) => s.track === t);
    const out = mine.filter((s) => s.state !== 'done').length;
    lines.push(`${t}: ${out} out, ${mine.length - out} done`);
    for (const s of mine) lines.push(`  ${row(s)}`);
  }
  return { data: { agents: states, tracks }, text: lines.join('\n') };
}

const SUBCOMMANDS: Record<string, ((ctx: CommandContext) => CommandResult) | undefined> = { start: runStart, done: runDone, list: runList };

export async function run(ctx: CommandContext) {
  const [sub, ...rest] = ctx.argv;
  const fn = SUBCOMMANDS[sub ?? ''];
  if (!fn) usage(`pixelriver agent needs a subcommand: ${Object.keys(SUBCOMMANDS).join(', ')}${sub ? ` (got "${sub}")` : ''}`);
  return fn({ ...ctx, argv: rest });
}
