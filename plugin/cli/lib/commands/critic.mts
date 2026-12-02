// `pixelriver critic packet --round <n> [--sizes all|<list>] [--opening 3,10,60] [--start <steps.json>] [--play <steps.json>] [--bot <id>|none] [--states a,b@6/18/40|none|<states.json>] [--frames N|6,18,40] [--keep-brief] [--reuse-build] [--early] [--dir <game dir>]`
// `pixelriver critic scores [--round <n>]`
// `pixelriver critic record (--round <n> | --audit [--round <k> [--checks <n,…>]]) --mode workflow|subagents|single [--agents N] [--fallback "<why>"] [--depth "<furthest point>" --ending seen|not-seen --top-fun "<…>" --top-bug "<…>"]`
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, count, fail, usage } from '../output.mts';
import { KIT_STEPS, parseJsonText, parseScript, SpecError } from '../scenario-spec.mts';
import { criticHandoffOf, criticPacket, formatPacket, handoffText, MAX_STRIP, OPENING_KIT_STEPS, PACKET_DIR, playedOwnRun } from '../critic-packet.mts';
import type { CriticHandoff } from '../critic-packet.mts';
import { readAgentRuns } from '../agent-ledger.mts';
import { sizesFlag } from './playtest.mts';
import { findProjectRoot, PROJECT_FILE, readProject } from '../project.mts';
import { CRITIC_DIMENSIONS, GAME_COVERS, HEADING_RE, auditRecord, briefCapsAt, criticBarOf, criticLog, criticRoundScope, headCommit, readWikiPage, roundScores, scopedRoundDims, wikiRootFor } from '../wiki.mts';
import { criticSummary, dimLabel, orchestrationText } from '../progress.mts';
import { markScopedRound } from '../wiki-records.mts';
import { ORCHESTRATION_MODES } from '../review-workflow.mts';
import { orchestrationErrors } from '../review.mts';
import { ensureLocalDir } from '../build-cache.mts';
import { linkBelowScratch, toPosix } from '../paths.mts';
import { errorMessage } from '../guards.mts';
import type { CommandContext } from './index.mts';

const str = (flags: Record<string, unknown>, k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]));

/**
 * --start <steps.json | inline JSON>: how to get from the title into play (real input on the production page): a
 * step list or a script; steps that work without the kit (click, tap, keys, wait, blur, screenshot), and the kit
 * steps that leave its clock running: until (wait for a game event, objective or state) and bot.
 */
export function startFlag(raw: string | undefined, cwd: string) {
  return realInputFlag(raw, cwd, 'start');
}

/**
 * --play <steps.json | inline JSON>: the game's own play input, looped from Start while the timed opening shots are
 * taken (real input on the production page): click, tap, keys, wait, blur, until and bot, and screenshot (taken on the
 * first pass).
 */
export function playFlag(raw: string | undefined, cwd: string) {
  return realInputFlag(raw, cwd, 'play');
}

/** --bot <id>|none: the game's bot that plays the opening when there is no --play (default: the first it declares). */
export function botFlag(raw: string | undefined) {
  if (raw === undefined) return null;
  const id = raw.trim();
  if (!id || !/^[\w.:-]{1,64}$/.test(id)) usage('--bot takes the id of a bot the game declares in definePlaytest({ bots }), or none');
  return id;
}

/** A step list of real input that runs on wall time, with the kit only for until and bot (--start, --play). */
function realInputFlag(raw: string | undefined, cwd: string, flag: 'start' | 'play') {
  if (raw === undefined) return null;
  const inline = /^\s*[[{]/.test(raw);
  const file = inline ? null : path.resolve(cwd, raw);
  if (file && !existsSync(file)) usage(`--${flag}: no such file ${raw} (give a JSON step list, inline or in a file)`);
  let steps;
  try {
    steps = parseScript(parseJsonText(inline ? raw : readFileSync(file!, 'utf8'), inline ? `--${flag}` : raw), `--${flag}`).steps;
  } catch (err) {
    if (err instanceof SpecError) usage(`--${flag}: ${err.message}`);
    throw err;
  }
  const bad = steps.find((s) => (KIT_STEPS.includes(s.kind) && !OPENING_KIT_STEPS.includes(s.kind)) || ['reload', 'goto'].includes(s.kind));
  if (bad) usage(`--${flag} runs on the production page without the kit: use click, tap, keys, wait and blur (not ${bad.kind}); to wait for the game, {"until": {"event": "<name>"}} waits for one of its events (the opening then runs with the kit on, its clock running), and {"bot": "<id>"} starts one of its bots`);
  if (!steps.length) usage(flag === 'start' ? '--start needs at least one step, e.g. [{"click": "#play"}, {"click": ".level-1"}]' : '--play needs at least one step, e.g. [{"keys": {"down": ["ArrowRight"], "frames": 40}}, {"keys": ["Space"]}]');
  return steps;
}

/** Frame counts after an injected state: each 1-3600, at most MAX_STRIP, sorted without repeats; null when invalid. */
function frames(list: readonly unknown[]): number[] | null {
  const nums = list.map((s) => (typeof s === 'number' ? s : Number(String(s).trim())));
  if (!nums.length || nums.length > MAX_STRIP || nums.some((n) => !Number.isInteger(n) || n < 1 || n > 3600)) return null;
  return [...new Set(nums)].sort((a, b) => a - b);
}

/**
 * --frames N | f1,f2,…: the frames ticked after each injected state before its capture; a list captures a strip (one
 * row per frame in the state's sheet). A single number stays a number.
 */
export function framesFlag(raw: string | undefined): number | number[] | undefined {
  if (raw === undefined) return undefined;
  const list = frames(String(raw).split(','));
  if (!list) usage(`--frames takes frame counts from 1 to 3600: one (60) or a strip of up to ${MAX_STRIP} (6,18,40)`);
  return list.length === 1 && !String(raw).includes(',') ? list[0] : list;
}

/**
 * --states: `none`, a comma list of setup scenario names where `name@6/18/40` gives that state its own frames (a
 * strip), or JSON (inline or a .json file): ["boss", {"name": "victory", "frames": [6, 18, 40]}].
 */
export function statesFlag(raw: string | undefined, cwd: string): { name: string; frames?: number[] }[] | null {
  if (raw === undefined) return null;
  const text = raw.trim();
  if (/^none$/i.test(text)) return [];
  const bad: (why: string) => never = (why) => usage(`--states: ${why} (names, name@6/18/40 for a strip of frames, none, or JSON: ["boss", {"name": "victory", "frames": [6, 18, 40]}])`);
  const one = (name: unknown, list?: unknown) => {
    const n = String(name ?? '').trim();
    if (!n) bad('a state needs a name');
    if (list === undefined) return { name: n };
    const f = frames(Array.isArray(list) ? list : []);
    if (!f) bad(`"${n}": frames must be 1-${MAX_STRIP} counts from 1 to 3600`);
    return { name: n, frames: f };
  };
  if (/^[[{]/.test(text) || /\.json$/i.test(text)) {
    const inline = /^[[{]/.test(text);
    const file = inline ? null : path.resolve(cwd, text);
    if (file && !existsSync(file)) bad(`no such file ${text}`);
    let data: unknown;
    try {
      data = JSON.parse(inline ? text : readFileSync(file!, 'utf8'));
    } catch (err) {
      bad(`invalid JSON (${String(errorMessage(err) ?? err).split('\n')[0]})`);
    }
    if (!Array.isArray(data)) bad('JSON must be a list');
    return data.map((s) => (typeof s === 'string' ? one(s) : s && typeof s === 'object' ? one(s.name, s.frames) : bad('each entry is a name or {"name", "frames"}')));
  }
  return text.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    const at = s.indexOf('@');
    return at < 0 ? one(s) : one(s.slice(0, at), s.slice(at + 1).split('/'));
  });
}

/** @param ctx */
export async function run({ argv, flags, cwd }: CommandContext) {
  const [sub, ...extra] = argv;
  if (sub === 'scores') return runScores({ argv: extra, flags, cwd });
  if (sub === 'record') return runRecord({ argv: extra, flags, cwd });
  if (sub !== 'packet') usage(`pixelriver critic needs a subcommand: packet, scores or record${sub ? ` (got "${sub}")` : ''}`);
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')}`);
  const roundRaw = str(flags, 'round');
  if (roundRaw === undefined) usage('pixelriver critic packet needs --round <n> (the critic round the packet is for: 1, 2, …)');
  const round = Number(roundRaw);
  if (!Number.isInteger(round) || round < 1 || round > 99) usage('--round must be an integer from 1 to 99');
  const openingRaw = str(flags, 'opening');
  let opening;
  if (openingRaw !== undefined) {
    opening = openingRaw.split(',').map((s) => Number(s.trim().replace(/s$/i, '')));
    if (!opening.length || opening.some((s) => !Number.isFinite(s) || s <= 0 || s > 300)) usage('--opening takes seconds after Start, comma-separated, each 1-300 (e.g. 3,10,60)');
  }
  const states = statesFlag(str(flags, 'states'), cwd);
  const stateFrames = framesFlag(str(flags, 'frames'));
  const packet = await criticPacket({
    cwd,
    round,
    dir: str(flags, 'dir'),
    sizes: sizesFlag(flags),
    opening,
    states,
    start: startFlag(str(flags, 'start'), cwd),
    play: playFlag(str(flags, 'play'), cwd),
    bot: botFlag(str(flags, 'bot')),
    ...(stateFrames !== undefined ? { stateFrames } : {}),
    keepBrief: flags['keep-brief'] === true,
    reuseBuild: flags['reuse-build'] === true,
    early: flags.early === true,
  });
  return { data: packet, text: formatPacket(packet, cwd), exitCode: packet.openings.every((o) => o.loadOk) ? 0 : 1 };
}

// ------------------------------------------------------------------------------------------------- scores

/** "Next round: …", "Planned changes: …" under a round: what the next round will be rated on. */
const PLANNED_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:next round|planned(?:\s+changes)?|plan for (?:the next round|round \d+))(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*)$/i;
/** "Changes built: …" under a round: what was built after it was rated (critic-round.md §3; the next round rates it). */
const BUILT_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?changes built(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*)$/i;

/** A round's heading and block lines in a page body: from its heading to the next heading of the same or a higher level. */
function roundBlock(body: unknown, headingLine: number) {
  const lines = String(body).split('\n');
  const h = HEADING_RE.exec(lines[headingLine] ?? '');
  const level = h ? h[1].length : 3;
  const out = [];
  for (let i = headingLine + 1; i < lines.length; i++) {
    const x = HEADING_RE.exec(lines[i]);
    if (x && x[1].length <= level) break;
    out.push(lines[i]);
  }
  return { heading: h ? h[2].trim() : 'Round', lines: out };
}

/**
 * Every critic dimension of a logged round (default: the last) under its display name, the change from the round
 * before, the bar and the dimensions below it, and the changes planned for the next round. Null when no round is logged.
 * @param root project root
 */
export function criticScores(root: string, { round = null }: { round?: number | null } = {}) {
  const project = readProject(root);
  const page = readWikiPage(wikiRootFor(root, project), 'polish/juice.md');
  const log = page && !page.error ? criticLog(page.body) : null;
  if (!log?.rounds.length) return null;
  const r = round === null ? log.rounds.at(-1) : log.rounds.find((x) => x.n === round);
  if (!r) throw new CliError(`critic round ${round} is not logged in polish/juice.md (logged: ${log.rounds.map((x) => x.n).join(', ')})`, 1);
  const prev = log.rounds.filter((x) => x.n < r.n).at(-1) ?? null;
  const bar = criticBarOf(project, log);
  // the scoped extra round's left-out dimensions at their last earlier score, and the brief's caps, as lint reads them
  const capped = briefCapsAt(root, project);
  const own = roundScores(log, r, criticRoundScope(log, root, r.n));
  const rows = CRITIC_DIMENSIONS.map((dim) => {
    const got = own.get(dim);
    const score = got?.score ?? null;
    const previous = prev?.scores.get(dim)?.score ?? null;
    const carriedFrom = got && got.from !== r.n ? got.from : null;
    return {
      dim, label: dimLabel(dim), score, previous, change: score !== null && previous !== null && carriedFrom === null ? Math.round((score - previous) * 10) / 10 : null,
      belowBar: !capped.has(dim) && (score === null || score < bar), ...(carriedFrom !== null ? { carriedFrom } : {}), ...(capped.has(dim) ? { capped: capped.get(dim) } : {}),
    };
  });
  const block = roundBlock(page!.body, r.line);
  const pick = (re: RegExp) => block.lines.map((l) => re.exec(l)?.[1]?.trim()).filter(Boolean);
  // !: r is one of log.rounds (found or thrown on above), so criticSummary finds round r.n in the same log
  const s = criticSummary(log, project, r.n, { capped, root })!;
  const handoff = (r.handoff ?? []).map(({ critic, furthest, endingSeen, topFun, topBug }) => ({ critic, furthest, endingSeen, topFun, topBug }));
  return { round: r.n, heading: block.heading, rounds: log.rounds.length, previous: prev?.n ?? null, bar, mean: s.mean, atBar: s.atBar, total: s.total, rows, below: rows.filter((x) => x.belowBar), built: pick(BUILT_RE), planned: pick(PLANNED_RE), handoff, commit: r.commit ?? null };
}

/** The scores as text: one row per dimension, then the dimensions below the bar and the next round's planned changes. */
export function formatScores(s: NonNullable<ReturnType<typeof criticScores>>) {
  const width = Math.max(...s.rows.map((x) => x.label.length));
  const change = (x: { change: number | null; previous: number | null; score: number | null }) => (x.change === null ? (x.previous === null && s.previous !== null && x.score !== null ? 'new' : '') : x.change > 0 ? `+${x.change}` : x.change < 0 ? `${x.change}` : '=');
  const lines = [`critic round ${s.round} ("${s.heading}"; ${count(s.rounds, 'round')} logged${s.previous !== null ? `, change from round ${s.previous}` : ''}), bar ${s.bar}: ${s.mean !== null ? `mean ${s.mean}, ` : ''}${s.atBar} of ${s.total} at ${s.bar}+`];
  const note = (x: { score: number | null; belowBar: boolean; carriedFrom?: number; capped?: string }) => [x.score === null && !x.capped ? 'not scored' : x.belowBar ? 'below the bar' : '', x.carriedFrom ? `from round ${x.carriedFrom} (scoped round)` : '', x.capped && (x.score === null || x.score < s.bar) ? `capped by the brief ("${x.capped.slice(0, 60)}")` : ''].filter(Boolean).join(', ');
  for (const x of s.rows) lines.push(`  ${x.label.padEnd(width)}  ${String(x.score ?? '—').padEnd(4)}  ${change(x).padEnd(5)} ${note(x)}`.trimEnd());
  lines.push(s.below.length ? `below the bar (${s.bar}): ${s.below.map((x) => (x.score === null ? `${x.label} (not scored)` : `${x.label} ${x.score}`)).join(', ')}` : `every dimension is at ${s.bar}+`);
  for (const h of s.handoff ?? []) lines.push(`critic ${h.critic}: ${handoffText({ depth: { furthest: h.furthest, endingSeen: h.endingSeen }, topFun: h.topFun, topBug: h.topBug })}`);
  if (s.handoff && !s.handoff.length) lines.push(`no handoff logged for round ${s.round}: add each critic's depth (furthest point, ending seen or not), top fun issue and top bug under it (references/critic-round.md section 3)`);
  if (s.planned.length) lines.push(`planned for the next round: ${s.planned.join(' ')}`);
  if (s.built.length) lines.push(`changes built since round ${s.round} (the next round rates them): ${s.built.join(' ')}`);
  if (!s.planned.length && !s.built.length) lines.push(`planned for the next round: none written yet: add a "Next round: <the changes>" line under "${s.heading}" in polish/juice.md`);
  return lines.join('\n');
}

function runScores({ argv, flags, cwd }: Pick<CommandContext, 'argv' | 'flags' | 'cwd'>) {
  if (argv.length) usage(`Unexpected argument${argv.length === 1 ? '' : 's'}: ${argv.join(' ')}`);
  const raw = str(flags, 'round');
  const round = raw === undefined ? null : Number(raw);
  if (round !== null && (!Number.isInteger(round) || round < 1 || round > 99)) usage('--round must be an integer from 1 to 99');
  const root = findProjectRoot(cwd);
  let s;
  try {
    s = criticScores(root, { round });
  } catch (err) {
    if (err instanceof CliError) throw err;
    fail((err as Error).message, 1); // as Error: not checked; criticScores' own throws are CliError (rethrown above), the rest Node's and JS's own errors
  }
  if (!s) return { data: { round: null, rows: [] }, text: "no critic round logged in polish/juice.md ## Critic pass yet: pixelriver critic packet --round 1 makes the first round's captures (pixelriver-build references/critic-round.md)" };
  return { data: s, text: formatScores(s) };
}

// ------------------------------------------------------------------------------------------------- record

export const AUDIT_DIR = path.join('.pixelriver', 'audit');

/**
 * Where the orchestration record of a critic round or a done audit goes (K7; progress.mts readOrchestration reads it):
 * .pixelriver/critic/r<n>/record.json, .pixelriver/audit/record.json, or .pixelriver/audit/r<k>/record.json for re-audit k.
 */
export function recordFile(root: string, { kind, round }: { kind: 'critic' | 'audit'; round: number | null }) {
  if (kind === 'critic') return path.join(root, PACKET_DIR, `r${round}`, 'record.json');
  return round === null ? path.join(root, AUDIT_DIR, 'record.json') : path.join(root, AUDIT_DIR, `r${round}`, 'record.json');
}

/**
 * The commit a critic round or done audit judged: a critic round's packet (packet.json git.commit: what the critics
 * saw), else HEAD. Null with no git.
 */
function judgedCommit(root: string, { kind, round }: { kind: 'critic' | 'audit'; round: number | null }) {
  if (kind === 'critic') {
    try {
      const c = JSON.parse(readFileSync(path.join(root, PACKET_DIR, `r${round}`, 'packet.json'), 'utf8'))?.git?.commit;
      if (typeof c === 'string' && /^[0-9a-f]{7,40}$/i.test(c)) return c.toLowerCase();
    } catch {
      // no packet: HEAD
    }
  }
  return headCommit(root);
}

/** A record.json of a critic round or a done audit; fields an older record holds are kept. */
export type OrchestrationRecord = {
  kind: 'critic' | 'audit'; round: number | null; at: string; orchestration: { mode: string; agents: number; fallbackReason: string | null };
  commit: string | null; covers: string[]; critics?: Array<{ file: string | null; missing?: boolean } & Partial<CriticHandoff>>; result?: 'incomplete'; notReached?: number[];
  [key: string]: unknown;
};

/**
 * Record which orchestration ran a critic round or a done audit: `{ kind, round, at, orchestration: { mode,
 * agents, fallbackReason }, commit, covers }` in its record.json; other fields already there are kept. `commit` is what
 * it judged (a critic round's packet commit, else HEAD; null with no git) and `covers` the game files it covers (src/,
 * public/, index.html): once they change since, pixelriver status shows the record as historical. The orchestration shape is
 * the review's (review.mts orchestrationErrors): a mode other than workflow needs the fallback reason, a single agent is
 * 1 agent.
 * A critic round's record also carries `critics`: each critic's handoff (`{ file, depth: { furthest, endingSeen },
 * topFun, topBug }`) read from its scores file in the packet, plus `handoff` when the caller gives one (a single critic
 * whose file has none). A handoff given earlier is kept only while a scores file still has none and the judged commit
 * is the same. A round folder that goes through a link below .pixelriver is refused.
 */
export function writeRecord(root: string, { kind, round, orchestration, handoff = null, notReached = [], now = new Date() }: { kind: 'critic' | 'audit'; round: number | null; orchestration: { mode: string; agents: number; fallbackReason: string | null }; handoff?: object | null; notReached?: number[]; now?: Date }): { file: string; record: OrchestrationRecord } {
  const what = kind === 'critic' ? 'critic round' : 'done audit';
  const errors = orchestrationErrors(orchestration).map((e) => e.replace(/\breview\b/g, what));
  if (errors.length) throw new CliError(errors.join('; '), 2);
  const file = recordFile(root, { kind, round });
  // the record is never read or written through a symbolic link or junction below .pixelriver
  if (linkBelowScratch(file)) throw new CliError(`${toPosix(path.relative(root, path.dirname(file)))} goes through a symbolic link or junction below .pixelriver, so nothing is written through it: remove the link, then run the command again`, 1);
  let old: Record<string, unknown> = {};
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) old = data;
  } catch {
    // a new record
  }
  const covers = GAME_COVERS.filter((p) => existsSync(path.join(root, p)));
  const record: OrchestrationRecord = { ...old, kind, round, at: now.toISOString(), orchestration: { mode: orchestration.mode, agents: orchestration.agents, fallbackReason: orchestration.fallbackReason ?? null }, commit: judgedCommit(root, { kind, round }), covers };
  // a done audit with checks its notes say were not reached is incomplete (never a pass); a later record of the same
  // audit with every check run drops the mark
  if (kind === 'audit') {
    delete record.result;
    delete record.notReached;
    if (notReached.length) Object.assign(record, { result: 'incomplete', notReached });
  }
  if (kind === 'critic') {
    const critics = criticHandoffs(root, round);
    // a handoff given by hand (--depth …) stays while the round still needs it: the same judged commit, and a scores
    // file with no handoff (or no scores file); the scores files cannot bring it back
    const needed = (!critics.length || critics.some((c) => c.missing)) && (old.commit ?? null) === record.commit;
    const earlier = needed && Array.isArray(old.critics) ? old.critics.filter((c) => c && typeof c === 'object' && c.file === null) : [];
    const byHand = handoff ? [{ file: null, ...handoff }] : earlier;
    critics.push(...byHand);
    record.critics = critics;
  }
  ensureLocalDir(root); // .pixelriver/ stays git-ignored
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  return { file, record };
}

/**
 * Each critic's handoff in a round's packet: the scores files (.pixelriver/critic/r<n>/scores.md, scores-<k>.md), in
 * critic order: `{ file, depth, topFun, topBug }`, or `{ file, missing: true }` for a file with no handoff lines.
 */
export function criticHandoffs(root: string, round: number | null) {
  const dir = path.join(root, PACKET_DIR, `r${round}`);
  let names: string[] = [];
  try {
    // by critic number: scores.md, then scores-2.md before scores-10.md
    const num = (n: string) => Number(/^scores(?:-(\d+))?\.md$/i.exec(n)![1] ?? 0);
    names = readdirSync(dir).filter((n) => /^scores(?:-\d+)?\.md$/i.test(n)).sort((a, b) => num(a) - num(b) || (a < b ? -1 : 1));
  } catch {
    names = [];
  }
  return names.map((name) => {
    let text = '';
    try {
      text = readFileSync(path.join(dir, name), 'utf8');
    } catch {
      text = '';
    }
    const h = criticHandoffOf(text);
    const file = `${PACKET_DIR.split(path.sep).join('/')}/r${round}/${name}`;
    if (!h) return { file, missing: true };
    // no run of its own: an ending it calls seen was a packet capture, and the packet's end states are injected setups
    if (!playedOwnRun(h.ownRun) && h.depth?.endingSeen === true) return { file, ...h, depth: { ...h.depth, endingSeen: false, injected: true as const } };
    return { file, ...h };
  });
}

/** The critic dimensions only play shows: scored from stills, they say little (agents/critic.md: play first). */
export const PLAY_DIMENSIONS = Object.freeze(['coreLoop', 'controlsFeel', 'challengePacing']);

/** A critic run in the agent ledger: the minutes it used of its box, and the notes file it was given (when recorded). */
type LedgerCriticRun = { used: number; box: number; notes: string | null };

/**
 * The critic runs of a round in the agent ledger (agent type, role or name "critic"), for scores files with no
 * "Elapsed:" line: the runs started since the round's packet was made and finished, each with the minutes it used, its
 * box and its notes file. Null when the packet gives no time.
 */
function ledgerCriticRuns(root: string, round: number): LedgerCriticRun[] | null {
  let packetAt = NaN;
  let box: number | null = null;
  try {
    const p: unknown = JSON.parse(readFileSync(path.join(root, PACKET_DIR, `r${round}`, 'packet.json'), 'utf8'));
    if (p && typeof p === 'object' && !Array.isArray(p)) {
      if ('at' in p && typeof p.at === 'string') packetAt = Date.parse(p.at);
      if ('agentMinutes' in p && typeof p.agentMinutes === 'number' && p.agentMinutes > 0) box = p.agentMinutes;
    }
  } catch {
    return null;
  }
  if (!Number.isFinite(packetAt)) return null;
  const runs: LedgerCriticRun[] = [];
  for (const a of readAgentRuns(root)) {
    if (![a.agentType, a.role, a.name].some((v) => typeof v === 'string' && /critic/i.test(v))) continue;
    const start = Date.parse(a.startedAt ?? '');
    const done = Date.parse(a.doneAt ?? '');
    if (!Number.isFinite(start) || !Number.isFinite(done) || start < packetAt || done < start) continue;
    const used = Math.round(((done - start) / 60000) * 10) / 10;
    const runBox = typeof a.box === 'number' && a.box > 0 ? a.box : box ?? CRITIC_BOX_DEFAULT;
    const notes = typeof a.notes === 'string' && a.notes ? toPosix(path.relative(root, path.resolve(root, a.notes))) : null;
    runs.push({ used, box: runBox, notes });
  }
  return runs;
}

/**
 * A scores file's minutes from the ledger's critic runs: the run whose notes file is that scores file; else, since the
 * ledger cannot tell the other runs apart, the one of the runs no scores file claims that used the least of its box
 * (`shortest` when there were several to pick from), so a short critic is never hidden behind a long one. Null when
 * no run is left.
 */
function ledgerMinutesFor(runs: LedgerCriticRun[], file: string): { used: number; box: number; shortest: boolean } | null {
  const own = runs.find((r) => r.notes === file);
  if (own) return { used: own.used, box: own.box, shortest: false };
  const free = runs.filter((r) => r.notes === null || !/\/scores(?:-\d+)?\.md$/.test(r.notes));
  if (!free.length) return null;
  const low = free.reduce((a, b) => (b.used / b.box < a.used / a.box ? b : a));
  return { used: low.used, box: low.box, shortest: free.length > 1 };
}

/** A critic's box when nothing records it (agents/critic.md: 10 minutes under a budget of 6 hours or less). */
const CRITIC_BOX_DEFAULT = 10;

/**
 * The warnings `pixelriver critic record` prints about critics that did not play: a critic whose scores file shows no
 * run of its own ("Own run:" missing or saying none) and that used under a third of its box (its "Elapsed:" line, else
 * the agent ledger's run for that scores file, else the shortest critic run since the packet), or whose time is not
 * known; and an ending it called seen without a run (counted as not seen: the
 * packet's end states are injected setups).
 */
export function criticPlayWarnings(root: string, round: number, critics: ReadonlyArray<Record<string, unknown>>): string[] {
  const lines: string[] = [];
  let ledger: LedgerCriticRun[] | null | undefined;
  for (const c of critics) {
    if (c.missing === true || typeof c.file !== 'string') continue;
    const ownRun = typeof c.ownRun === 'string' ? c.ownRun : undefined;
    if (playedOwnRun(ownRun)) continue;
    const e = c.elapsed;
    let time: { used: number; box: number; from: string; who?: string } | null = null;
    if (e && typeof e === 'object' && 'used' in e && 'box' in e && typeof e.used === 'number' && typeof e.box === 'number' && e.box > 0) time = { used: e.used, box: e.box, from: 'its Elapsed line' };
    else {
      if (ledger === undefined) ledger = ledgerCriticRuns(root, round);
      const run = ledger ? ledgerMinutesFor(ledger, c.file) : null;
      if (run) time = { used: run.used, box: run.box, from: 'the agent ledger', ...(run.shortest ? { who: 'the shortest critic run since the packet (the ledger names no run for this scores file)' } : {}) };
    }
    const d = c.depth;
    const injected = d && typeof d === 'object' && 'injected' in d && d.injected === true;
    if (time && time.used >= time.box / 3) {
      if (injected) lines.push(`  ${c.file}: ending counted as not seen: no run of its own, so it saw the end only in the packet's injected setups`);
      continue;
    }
    const said = ownRun === undefined ? 'no "Own run:" line' : `"Own run: ${ownRun}"`;
    const used = time ? `, and ${time.who ?? 'it'} used ${time.used} of its ${time.box} min (${time.from}), under a third of its box` : '';
    const ending = injected ? '; its ending is counted as not seen (only the packet\'s injected setups showed it)' : '';
    lines.push(`  warning: ${c.file} shows no run of its own (${said})${used}: ${PLAY_DIMENSIONS.join(', ')} were scored from stills${ending}. Have a fresh critic play the game first (pixelriver playtest script from Start with the game's bot or held keys, agents/critic.md) and score those again, or log the round saying they come from stills`);
  }
  return lines;
}

const intFlag = (flags: Record<string, unknown>, k: string, min: number, max: number, why: string) => {
  const raw = str(flags, k);
  if (raw === undefined) return null;
  const n = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || n < min || n > max) usage(`--${k} must be an integer from ${min} to ${max} (${why})`);
  return n;
};

/**
 * --depth "<furthest point>" --ending seen|not-seen --top-fun "<…>" --top-bug "<…>": a critic's handoff given by hand
 * (a single critic whose scores file has none). Null when none is given; refused with --audit.
 */
function handoffFlags(flags: Record<string, unknown>, audit: boolean) {
  const depth = str(flags, 'depth');
  const ending = str(flags, 'ending');
  const topFun = str(flags, 'top-fun');
  const topBug = str(flags, 'top-bug');
  if ([depth, ending, topFun, topBug].every((x) => x === undefined)) return null;
  if (audit) usage('--depth, --ending, --top-fun and --top-bug are a critic\'s handoff: they go with --round <n>, not --audit');
  if (!depth?.trim()) usage('a handoff needs --depth "<the furthest point the critic reached>" (with --ending seen|not-seen, --top-fun and --top-bug)');
  if (ending !== undefined && !/^(?:seen|not-seen|not seen|unknown)$/i.test(ending.trim())) usage(`--ending must be seen, not-seen or unknown (got "${ending}")`);
  const seen = ending === undefined || /^unknown$/i.test(ending.trim()) ? null : /^seen$/i.test(ending.trim());
  return { depth: { furthest: depth.trim(), endingSeen: seen }, topFun: topFun?.trim() || null, topBug: topBug?.trim() || null };
}

/** The refusal for a done audit recorded while the stage is not finishing (or done). */
export function auditStageRefusal(stage: string | null) {
  return `pixelriver critic record --audit refused: the stage is ${stage ?? 'unset'}, and the done audit is Finishing 7: it starts once the stage is finishing (pixelriver project set stage=finishing; under a time budget that waits for the quality floor, and the minutes before it go to the lowest critic dimensions). An audit run before then judged a game still being built: run it again once the stage is finishing (pixelriver-build references/done-audit.md)`;
}

/**
 * The head of an audit notes file's check line, after markdown emphasis is dropped: "- 9 evidence", "| 14 | review",
 * "Check 9 (evidence)", "9. Evidence". The id is 1-15; what follows holds the state. An indented line (a sub-item of a
 * check, "  - 3 of 10 spot-checks: pass") and a count ("3 of 10", "12 min") are no check line.
 */
const NOTE_HEAD_RE = /^\s?(?:[|>]\s*)*(?:[-*+]\s+)?(?:check\s*)?(\d{1,2})(?![\d:])(?!\s+(?:of|out of|min|minutes?|seconds?|s|ms|px)\b|\s*[%/])(?:[.)]\s*)?(.*)$/i;
/**
 * A check's state in the rest of its line: the first one after a separator (a colon, a dash, a table bar), so a name
 * with its own colon ("9 evidence (plan.md:14): not reached") or a dash ("10 asset pages — not reached") is read.
 */
const NOTE_STATE_RE = /(?:[:|—–]|\s-|^-)\s*(pass(?:ed|es)?|fail(?:ed|s)?|n\/a|not applicable|not[ -]reached|not[ -]run|did not (?:reach|run|get to)|unreached|partial(?:ly)?|partly|skipped|incomplete)\b/i;
/** The states that close a check: it ran (pass or fail) or does not apply to the game (n/a). */
const CLOSED_STATE = new Set(['pass', 'fail', 'n/a']);
/** The auditor's clock line: "Elapsed: 3 of 15 min" (agents/auditor.md, the time box). */
const ELAPSED_RE = /\belapsed\b\W*(\d+(?:\.\d+)?)\s*(?:min(?:utes?)?\s*)?(?:of|\/)\s*(\d+(?:\.\d+)?)\s*min/i;
/** A notes file's "Audited commit: <sha>" line. */
const NOTES_COMMIT_RE = /\baudited commit\b\W*([0-9a-f]{4,40})\b/i;
/** Every done audit check (references/done-audit.md: 1-8 behaviour and security, 9-15 records). */
export const AUDIT_CHECKS: readonly number[] = Object.freeze(Array.from({ length: 15 }, (_, i) => i + 1));

/** A state word as the record names it. */
function stateOf(word: string) {
  const w = word.toLowerCase();
  if (w.startsWith('pass')) return 'pass';
  if (w.startsWith('fail')) return 'fail';
  if (w === 'n/a' || w === 'not applicable') return 'n/a';
  if (/^(?:partial|partly)/.test(w)) return 'partial';
  if (w === 'skipped' || w === 'incomplete') return w;
  return 'not reached';
}

export type AuditNotes = { files: string[]; asked: number[]; open: Array<{ id: number; state: string }>; elapsed: { used: number; box: number } | null };

/** A notes file's text and facts, or null when it cannot be read. */
function readNotes(file: string): { text: string; commit: string | null; mtimeMs: number; birthtimeMs: number } | null {
  try {
    const text = readFileSync(file, 'utf8');
    const st = statSync(file);
    const c = NOTES_COMMIT_RE.exec(text.replace(/[`*_]/g, ''));
    return { text, commit: c ? c[1].toLowerCase() : null, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs };
  } catch {
    return null;
  }
}

/** Whether two "Audited commit" values name one commit (one a prefix of the other); unknown on either side is a match. */
const sameCommit = (a: string | null, b: string | null) => a === null || b === null || a.startsWith(b) || b.startsWith(a);

/**
 * The notes files of an audit, in reading order: the first audit's .pixelriver/audit/notes.md, then the follow-up
 * auditor's notes-2.md; a re-audit's newest reaudit-<commit>.md, then its reaudit-<commit>-2.md. A follow-up file is
 * left out when it is another audit's: its "Audited commit" differs, or it was last written before the first file was
 * made (a notes-2.md left from an earlier audit).
 */
function notesFiles(dir: string, round: number | null): string[] {
  let first = 'notes.md';
  if (round !== null) {
    let all: string[] = [];
    try {
      all = readdirSync(dir);
    } catch {
      all = [];
    }
    const base = all.filter((n) => /^reaudit-(?:[0-9a-f]{4,40}|head)\.md$/i.test(n));
    if (!base.length) return [];
    const time = (n: string) => readNotes(path.join(dir, n))?.mtimeMs ?? 0;
    first = base.sort((a, b) => time(b) - time(a) || (a < b ? -1 : 1))[0];
  }
  const second = first.replace(/\.md$/, '-2.md');
  const a = readNotes(path.join(dir, first));
  const b = readNotes(path.join(dir, second));
  const names = a ? [first] : [];
  if (b && (!a || (sameCommit(a.commit, b.commit) && !(a.birthtimeMs > 0 && b.mtimeMs < a.birthtimeMs)))) names.push(second);
  return names;
}

/**
 * What an audit's notes files say (notesFiles): per check id 1-15 its last line, read in that order, so a later line
 * (the follow-up auditor's, or one the builder added after running a check) replaces an earlier one. `asked`: the checks
 * the audit owes, every check for a first audit, a re-audit's `checks` (else the ids its notes name). `open`: each asked
 * check whose last line is not pass, fail or n/a ("not reached", "partial"), or that has no line at all ("no line": an
 * auditor that stopped early often writes none). Nothing is asked when no notes file exists. `elapsed`: the last
 * "Elapsed: <m> of <box> min" line.
 */
export function auditNotes(root: string, round: number | null, { checks = null }: { checks?: number[] | null } = {}): AuditNotes {
  const dir = path.join(root, AUDIT_DIR);
  const last = new Map<number, string>();
  const files: string[] = [];
  let elapsed: AuditNotes['elapsed'] = null;
  for (const name of notesFiles(dir, round)) {
    const n = readNotes(path.join(dir, name));
    if (!n) continue;
    files.push(toPosix(path.join(AUDIT_DIR, name)));
    for (const raw of n.text.split(/\r?\n/)) {
      const line = raw.replace(/[`*_]/g, '');
      const e = ELAPSED_RE.exec(line);
      if (e) elapsed = { used: Number(e[1]), box: Number(e[2]) };
      const h = NOTE_HEAD_RE.exec(line);
      const id = h ? Number(h[1]) : 0;
      if (!h || id < 1 || id > AUDIT_CHECKS.length) continue;
      const s = NOTE_STATE_RE.exec(h[2]);
      if (s) last.set(id, stateOf(s[1]));
    }
  }
  const asked = !files.length ? [] : round === null ? [...AUDIT_CHECKS] : checks?.length ? [...checks] : [...last.keys()];
  const open = asked.filter((id) => !CLOSED_STATE.has(last.get(id) ?? '')).map((id) => ({ id, state: last.get(id) ?? 'no line' })).sort((x, y) => x.id - y.id);
  return { files, asked: asked.sort((x, y) => x - y), open, elapsed };
}

/** "checks 9, 10 not reached and 13 partial in .pixelriver/audit/notes.md (the auditor used 3 of its 15 min)". */
function notReachedText(n: AuditNotes) {
  const by = new Map<string, number[]>();
  for (const c of n.open) by.set(c.state, [...(by.get(c.state) ?? []), c.id]);
  const parts = [...by].map(([state, ids]) => `${ids.join(', ')} ${state === 'no line' ? 'with no line (never reported)' : state}`);
  const time = n.elapsed ? ` (the auditor used ${n.elapsed.used} of its ${n.elapsed.box} min)` : '';
  return `${n.open.length === 1 ? 'check' : 'checks'} ${parts.join(' and ')} in ${n.files.join(' and ')}${time}`;
}

const RUN_THE_REST = 'A pass needs every check run, each with its own line in the notes ("- <n> <name>: pass|fail — <where> — <what>"): give those checks to one more auditor, for them only, with the same box (its notes file: the first one\'s name with -2, as notes-2.md), or run the mechanical ones yourself (past the budget: their short form, pixelriver-build references/budget-mode.md) and add their lines to the notes; then record again';

/** The refusal for a done audit recorded as a pass while its notes have checks not reached. */
function auditPassRefusal(n: AuditNotes) {
  return `pixelriver critic record --audit refused: tech/verification.md ## Done audit ends "Result: pass", but ${notReachedText(n)}. ${RUN_THE_REST}. Until then the audit is incomplete: write "Result: fail (checks not reached: ${n.open.map((c) => c.id).join(', ')})" and record it so`;
}

/** The last overall "Result:" of tech/verification.md ## Done audit ("pass", "fail", "pass with exceptions"), or null. */
function verificationResult(root: string, project: Record<string, unknown>): string | null {
  const page = readWikiPage(wikiRootFor(root, project), 'tech/verification.md');
  return page ? auditRecord(page.body).result : null;
}

/** --checks 2,5 (a re-audit: the checks it was asked for, 1-15), or null when not given. */
function checksFlag(flags: Record<string, unknown>): number[] | null {
  const raw = str(flags, 'checks');
  if (raw === undefined) return null;
  if (flags.audit !== true || flags.round === undefined) usage('--checks goes with --audit --round <k>: the checks a re-audit was asked for');
  const ids = raw.split(/[\s,]+/).filter(Boolean).map(Number);
  if (!ids.length || ids.some((n) => !Number.isInteger(n) || n < 1 || n > AUDIT_CHECKS.length)) usage(`--checks takes check numbers 1-${AUDIT_CHECKS.length}, comma-separated (got "${raw}")`);
  return [...new Set(ids)];
}

function runRecord({ argv, flags, cwd }: Pick<CommandContext, 'argv' | 'flags' | 'cwd'>) {
  if (argv.length) usage(`Unexpected argument${argv.length === 1 ? '' : 's'}: ${argv.join(' ')}`);
  const audit = flags.audit === true;
  const round = intFlag(flags, 'round', 1, 99, audit ? 'the re-audit number; leave it out for the first audit' : 'the critic round');
  if (!audit && round === null) usage('pixelriver critic record needs --round <n> (the critic round) or --audit (the done audit), plus --mode workflow|subagents|single');
  const mode = str(flags, 'mode');
  if (mode === undefined) usage(`pixelriver critic record needs --mode ${ORCHESTRATION_MODES.join('|')}: how the ${audit ? 'done audit' : 'critic round'} ran`);
  if (!ORCHESTRATION_MODES.includes(mode)) usage(`--mode must be ${ORCHESTRATION_MODES.join(', ')} (got "${mode}")`);
  const agents = intFlag(flags, 'agents', 1, 1000, 'how many agents ran') ?? (mode === 'single' ? 1 : usage(`--mode ${mode} needs --agents <n>: how many agents ran (a workflow's result says it as orchestration.agents)`));
  if (mode === 'single' && agents !== 1) usage(`--mode single is 1 agent (got --agents ${agents}): drop --agents, or use --mode subagents --agents ${agents}`);
  const fallback = str(flags, 'fallback');
  const handoff = handoffFlags(flags, audit);
  if (mode !== 'workflow' && !fallback?.trim()) usage(`--mode ${mode} needs --fallback "<why not a workflow>" (e.g. "workflows not opted in", "no workflow tool on this host")`);
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) {
    throw new CliError(`no pixelriver/project.json in ${root} or above: pixelriver critic record writes into the game's .pixelriver/`, 1, { error: { code: 'not-a-project', fix: 'run it in the game folder, or pass --cwd <game folder>' } });
  }
  const kind = audit ? 'audit' : 'critic';
  let open: AuditNotes['open'] = [];
  let notes: AuditNotes | null = null;
  if (audit) {
    const project = readProject(root);
    const stage = typeof project.stage === 'string' ? project.stage : null;
    if (stage !== 'finishing' && stage !== 'done') throw new CliError(auditStageRefusal(stage), 1, { error: { code: 'audit-before-finishing', fix: 'pixelriver project set stage=finishing, then run the done audit' } });
    notes = auditNotes(root, round, { checks: checksFlag(flags) });
    open = notes.open;
    const claimed = verificationResult(root, project);
    if (open.length && claimed?.startsWith('pass')) throw new CliError(auditPassRefusal(notes), 1, { error: { code: 'audit-incomplete', fix: 'run the checks not reached, then record again' } });
  }
  const { file, record } = writeRecord(root, { kind, round, orchestration: { mode, agents, fallbackReason: fallback?.trim() || null }, handoff, notReached: open.map((c) => c.id) });
  const rel = path.relative(root, file).split(path.sep).join('/');
  const lines = [`recorded ${orchestrationText({ kind, round, ...record.orchestration })} -> ${rel} (pixelriver status lists it)`];
  if (notes && !notes.files.length) lines.push(`  no audit notes found (${toPosix(path.join(AUDIT_DIR, round === null ? 'notes.md' : 'reaudit-<commit>.md'))}): nothing shows which checks ran; an auditor writes one line per check there`);
  if (notes && open.length) lines.push(`  incomplete: ${notReachedText(notes)}: the audit is no pass until they run. ${RUN_THE_REST}; the record until then ends "Result: fail (checks not reached: ${open.map((c) => c.id).join(', ')})"`);
  // the scoped extra round: its durable mark in polish/juice.md ("Scoped round: …"), from the packet's window.extra.dims
  const scopedDims = audit || round === null ? null : scopedRoundDims(root, round);
  if (scopedDims && round !== null) lines.push(markScopedRound(root, readProject(root), round, scopedDims).text);
  for (const c of record.critics ?? []) lines.push(c.missing ? `  ${c.file}: no handoff (Depth: …; ending: seen | not seen, Top fun issue: …, Top bug: …, Own run: …): ask that critic, or log the round without it and say so` : `  ${c.file ?? '--depth'}: ${handoffText(c)}`);
  // critics that scored the play dimensions without playing: said, never silent
  if (!audit && round !== null && record.critics) lines.push(...criticPlayWarnings(root, round, record.critics));
  if (record.critics && !record.critics.length && existsSync(path.join(root, PACKET_DIR, `r${round}`, 'packet.json'))) lines.push('  no critic handoff found (no scores file in the packet): pass --depth "<furthest point>" --ending seen|not-seen --top-fun "<…>" --top-bug "<…>" for a critic that wrote none');
  return { data: { ...record, file: rel }, text: lines.join('\n') };
}
