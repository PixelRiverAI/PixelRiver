import { auditConflict, belowBar } from '../generation-core.mts';
import { AUDIT_CHECK_IDS, LICENSE_CHECK, REVIEW_CHECK, auditFailBlocks, isAuditCheck, isRetiredCheck } from '../audit-checks.mts';
// `pixelriver critic packet --round <n> [--sizes all|<list>] [--opening 3,10,60] [--start <steps.json>] [--play <steps.json>] [--bot <id>|none] [--states a,b@6/18/40|none|<states.json>] [--frames N|6,18,40] [--keep-brief] [--reuse-build] [--dir <game dir>]`
// `pixelriver critic scores [--round <n>]`
// `pixelriver critic pick (--old <r<n>|check-<n>|folder> --new <…> [--moments a,b] | --result <k>)`
// `pixelriver critic record (--round <n> | --audit [--round <k> [--checks <n,…>]]) [--mode workflow|subagents|single] [--agents N] [--fallback "<why>"] (a flag left out comes from pixelriver/project.json orchestration, the build's last critic or audit record and .pixelriver/agents.jsonl when they say it) [--depth "<furthest point>" --ending seen|not-seen --top-fun "<…>" --top-bug "<…>"]`
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, count, fail, usage } from '../output.mts';
import { KIT_STEPS, parseJsonText, parseScript, SpecError } from '../scenario-spec.mts';
import { criticHandoffOf, criticPacket, formatPacket, handoffText, MAX_STRIP, OPENING_KIT_STEPS, PACKET_DIR, playedOwnRun } from '../critic-packet.mts';
import type { CriticHandoff } from '../critic-packet.mts';
import { readAgentRuns } from '../agent-ledger.mts';
import { TAKE_OUT, notCleared, unclearedText } from '../recipes/shipped.mts';
import { sizesFlag } from './playtest.mts';
import { findProjectRoot, PROJECT_FILE, readProject } from '../project.mts';
import { CRITIC_DIMENSIONS, GAME_COVERS, HEADING_RE, auditRecord, briefCapsAt, criticBarOf, criticLog, criticRoundScope, headCommit, readWikiPage, roundScores, scopedRoundDims, wikiRootFor } from '../wiki.mts';
import { criticSummary, dimLabel, orchestrationText, targetsSummary } from '../progress.mts';
import { markLookRound, markScopedRound } from '../wiki-records.mts';
import { newestIsLookCheck } from '../checks-due.mts';
import { ORCHESTRATION_MODES } from '../review-workflow.mts';
import { orchestrationErrors, reviewStatus } from '../review.mts';
import { isAuditorRun, readAuditStops, type AuditStop } from '../hooks/subagent-stop.mts';
import { ensureLocalDir } from '../build-cache.mts';
import { linkBelowScratch, toPosix } from '../paths.mts';
import { errorMessage, isRecord } from '../guards.mts';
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
export async function run({ argv, flags, cwd, stderr }: CommandContext) {
  const [sub, ...extra] = argv;
  if (sub === 'scores') return runScores({ argv: extra, flags, cwd });
  if (sub === 'record') return runRecord({ argv: extra, flags, cwd });
  if (sub === 'pick') return runPick({ argv: extra, flags, cwd });
  if (sub !== 'packet') usage(`pixelriver critic needs a subcommand: packet, scores, pick or record${sub ? ` (got "${sub}")` : ''}`);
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
    // the start line (it takes minutes) and any wait for another browser run, as they happen
    say: (line) => stderr.write(`${line}\n`),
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
 * Every critic dimension of a logged round (default: the last) under its display name with its biggest flaw, the bar and
 * the dimensions below it, and the changes planned for the next round. Null when no round is logged. No mean and no
 * change from the round before: each round has its own critics, and two critics' numbers are not one scale
 * (`pixelriver critic pick` asks which build is better).
 * @param root project root
 */
export function criticScores(root: string, { round = null }: { round?: number | null } = {}) {
  const project = readProject(root);
  const page = readWikiPage(wikiRootFor(root, project), 'polish/juice.md');
  const log = page && !page.error ? criticLog(page.body) : null;
  if (!log?.rounds.length) return null;
  const r = round === null ? log.rounds.at(-1) : log.rounds.find((x) => x.n === round);
  if (!r) throw new CliError(`critic round ${round} is not logged in polish/juice.md (logged: ${log.rounds.map((x) => x.n).join(', ')})`, 1);
  const bar = criticBarOf(project, log);
  // the scoped extra round's left-out dimensions at their last earlier score, and the brief's caps, as lint reads them
  const capped = briefCapsAt(root, project);
  const own = roundScores(log, r, criticRoundScope(log, root, r.n));
  const rows = CRITIC_DIMENSIONS.map((dim) => {
    const got = own.get(dim);
    const score = got?.score ?? null;
    const carriedFrom = got && got.from !== r.n ? got.from : null;
    return {
      dim, label: dimLabel(dim), score, flaw: log.rounds.find((x) => x.n === got?.from)?.scores.get(dim)?.flaw ?? null,
      belowBar: belowBar(score, bar, capped.has(dim)), ...(carriedFrom !== null ? { carriedFrom } : {}), ...(capped.has(dim) ? { capped: capped.get(dim) } : {}),
    };
  });
  const block = roundBlock(page!.body, r.line);
  const pick = (re: RegExp) => block.lines.map((l) => re.exec(l)?.[1]?.trim()).filter(Boolean);
  // !: r is one of log.rounds (found or thrown on above), so criticSummary finds round r.n in the same log
  const s = criticSummary(log, project, r.n, { capped, root })!;
  const handoff = (r.handoff ?? []).map(({ critic, furthest, endingSeen, topFun, topBug }) => ({ critic, furthest, endingSeen, topFun, topBug }));
  return { round: r.n, heading: block.heading, rounds: log.rounds.length, bar, atBar: s.atBar, total: s.total, rows, below: rows.filter((x) => x.belowBar), built: pick(BUILT_RE), planned: pick(PLANNED_RE), handoff, commit: r.commit ?? null, targets: targetsSummary(root) };
}

/** The scores as text: one row per dimension, then the dimensions below the bar and the next round's planned changes. */
export function formatScores(s: NonNullable<ReturnType<typeof criticScores>>) {
  const width = Math.max(...s.rows.map((x) => x.label.length));
  const lines = [`critic round ${s.round} ("${s.heading}"; ${count(s.rounds, 'round')} logged), bar ${s.bar}: ${s.atBar} of ${s.total} at ${s.bar}+`];
  const note = (x: { score: number | null; flaw: string | null; belowBar: boolean; carriedFrom?: number; capped?: string }) => [x.score === null && !x.capped ? 'not scored' : x.belowBar ? `below the bar${x.flaw ? `: ${x.flaw}` : ''}` : '', x.carriedFrom ? `from round ${x.carriedFrom} (scoped round)` : '', x.capped && (x.score === null || x.score < s.bar) ? `capped by the brief ("${x.capped.slice(0, 60)}")` : ''].filter(Boolean).join(', ');
  for (const x of s.rows) lines.push(`  ${x.label.padEnd(width)}  ${String(x.score ?? '—').padEnd(4)}  ${note(x)}`.trimEnd());
  lines.push(s.below.length ? `below the bar (${s.bar}): ${s.below.map((x) => (x.score === null ? `${x.label} (not scored)` : `${x.label} ${x.score}`)).join(', ')}` : `every dimension is at ${s.bar}+`);
  // a graphicsArt at the bar never closes the look: the target scorers judge it against the pictures
  const look = s.targets;
  if (look && !look.complete) lines.push(`the look verdict is the target check's, not graphicsArt's: ${look.invalid ? 'the Game Targets file does not read' : `weighted ${look.weighted?.toFixed(1)}, not complete`} (pixelriver targets check)`);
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

// ------------------------------------------------------------------------------------------------- pick

/** `pixelriver critic pick`: the blind old-versus-new pick (blind-pick.mts), made or read back. */
async function runPick({ argv, flags, cwd }: Pick<CommandContext, 'argv' | 'flags' | 'cwd'>) {
  if (argv.length) usage(`Unexpected argument${argv.length === 1 ? '' : 's'}: ${argv.join(' ')}`);
  const [oldBuild, newBuild, moments, result] = [str(flags, 'old'), str(flags, 'new'), str(flags, 'moments'), intFlag(flags, 'result', 1, 999, 'the pick to read back')];
  const form = 'pixelriver critic pick --old <r<n>|check-<n>|folder> --new <r<n>|check-<n>|folder> [--moments <a,b>], then pixelriver critic pick --result <k>';
  if (result !== null ? oldBuild !== undefined || newBuild !== undefined || moments !== undefined : !oldBuild || !newBuild) usage(form);
  const root = findProjectRoot(cwd);
  const { formatPick, formatPickMade, makePick, pickResult } = await import('../blind-pick.mts');
  if (result !== null) {
    const r = pickResult(root, result);
    return { data: r, text: formatPick(r) };
  }
  const made = makePick(root, { cwd, oldBuild: oldBuild!, newBuild: newBuild!, moments: moments?.split(',').map((m) => m.trim()).filter(Boolean) }); // usage refused either one missing
  return { data: made, text: formatPickMade(made) };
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
  checks?: number[]; overridden?: RecordedOverride[]; failed?: RecordedFail[];
  [key: string]: unknown;
};

/** An auditor's fail that a later line of the lead's passes, standing when the audit was recorded: the check and the two lines. */
export type RecordedOverride = { id: number; file: string; auditor: string; leadFile: string; lead: string };
/**
 * A fail that no later line passes, standing when the audit was recorded: the check and the line, the auditor's or (`by`)
 * the lead's own, or the game's license problems, whatever the lines say (`licenses`).
 */
export type RecordedFail = { id: number; file: string; auditor: string; by?: 'lead' | 'licenses' };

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
 * A done audit's record also carries the checks it owed (`checks`, from its notes) and, while any stands, `overridden`:
 * each auditor's fail that a later line of the lead's passes, and `failed`: each fail that no later line
 * passes (lint done-audit-overridden errors at Finishing while one is listed under a "Result: pass"); a later record of
 * the same audit where none stands drops them.
 */
export function writeRecord(root: string, { kind, round, orchestration, handoff = null, notReached = [], checks = [], overridden = [], failed = [], now = new Date() }: { kind: 'critic' | 'audit'; round: number | null; orchestration: { mode: string; agents: number; fallbackReason: string | null }; handoff?: object | null; notReached?: number[]; checks?: number[]; overridden?: RecordedOverride[]; failed?: RecordedFail[]; now?: Date }): { file: string; record: OrchestrationRecord } {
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
    delete record.checks;
    delete record.overridden;
    delete record.failed;
    if (notReached.length) Object.assign(record, { result: 'incomplete', notReached });
    if (checks.length) record.checks = checks;
    if (overridden.length) record.overridden = overridden;
    if (failed.length) record.failed = failed;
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
  return `pixelriver critic record --audit refused: the stage is ${stage ?? 'unset'}, and the done audit is Finishing 7: it starts once the stage is finishing (pixelriver project set stage=finishing). An audit run before then judged a game still being built: run it again once the stage is finishing (pixelriver-build references/done-audit.md)`;
}

/**
 * The head of an audit notes file's check line, after markdown emphasis is dropped: "- 9 evidence", "| 14 | review",
 * "Check 9 (evidence)", "9. Evidence". The id is a check of the audit; what follows holds the state. An indented line (a sub-item of a
 * check, "  - 3 of 10 spot-checks: pass") and a count ("3 of 10", "12 min") are no check line.
 */
const NOTE_HEAD_RE = /^\s?(?:[|>]\s*)*(?:[-*+]\s+)?(?:check\s*)?(\d{1,2})(?![\d:])(?!\s+(?:of|out of|min|minutes?|seconds?|s|ms|px)\b|\s*[%/])(?:[.)]\s*)?(.*)$/i;
/**
 * A check's state in the rest of its line: the first one after a separator (a colon, a dash, a table bar), so a name
 * with its own colon ("9 evidence (plan.md:14): not reached") or a dash ("10 asset pages — not reached") is read.
 */
const NOTE_STATE_RE = /(?:[:|—–]|\s-|^-)\s*(pass(?:ed|es)?|fail(?:ed|s)?|n\/a|not applicable|not[ -]reached|not[ -]run|did not (?:reach|run|get to)|unreached|partial(?:ly)?|partly|skipped|incomplete)\b/i;
/** Why a check with no closing line, or none of an auditor's, is still open (AuditNotes `open`), beside the states its line can say. */
const NO_LINE = 'no line';
const LEAD_ALONE = 'passed only by a line of the lead\'s (or one added after the auditor stopped)';
/** The states that close a check: it ran (pass or fail) or does not apply to the game (n/a). */
const CLOSED_STATE = new Set(['pass', 'fail', 'n/a']);
/** The auditor's clock line: "Elapsed: 3 of 15 min" (agents/auditor.md, the time box). */
const ELAPSED_RE = /\belapsed\b\W*(\d+(?:\.\d+)?)\s*(?:min(?:utes?)?\s*)?(?:of|\/)\s*(\d+(?:\.\d+)?)\s*min/i;
/** A notes file's "Audited commit: <sha>" line. */
const NOTES_COMMIT_RE = /\baudited commit\b\W*([0-9a-f]{4,40})\b/i;
/** The mark the lead puts on its own line in an audit's notes ("- 9 Evidence (lead): pass"; references/done-audit.md, Record). */
const LEAD_MARK_RE = /\(\s*lead\s*\)/i;
/** The auditor's start at the top of its notes (agents/auditor.md: the `date +%s` it writes first): epoch seconds. */
const NOTES_START_RE = /(?<![\d-])(1[5-9]\d{8}|2\d{9})(?![\d-])/;
/** A picture or a JSON file a notes line cites by its path (relative to the game, or absolute); isRunEvidence picks the evidence. */
const CITED_FILE_RE = /[^\s`'"()<>[\]{},;|]+\.(?:png|jpe?g|webp|gif|json)(?![\w.])/gi;
/** A JSON file that is a run's report: report.json or hitch.json, or any file under a run folder of .pixelriver. */
const RUN_REPORT_RE = /(?:^|\/)(?:report|hitch)\.json$|(?:^|\/)\.pixelriver\/(?:playtest|perf|scenarios)\//i;
/** The ledger's done time and a notes file's last change are taken a moment apart (whole seconds in the ledger). */
const STOP_SLACK_MS = 2000;
/** An auditor's 14 fail line that says the fail blocks ("blocker", "blocks done"), unless it says it does not ("not a blocker"). */
const BLOCKS_RE = /\bblock(?:s|er|ing)?\b/i;
const NOT_BLOCKS_RE = /(?:\b(?:not|never|no|non)|n't)[\s-]+(?:a\s+)?block/i;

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

/**
 * An auditor's fail on a check that a later line of the lead's turns to pass or n/a: where each line is (the lines, as
 * written, clipped), when that auditor stopped (`since`, ms: its copy's stop, else from its notes and the agent ledger;
 * null when they do not say), the captures or run reports the lead's line cites that were made after it stopped, and
 * whether the fail blocks done beyond the checks that always do (`blocks`: the auditor's line under 14 says so; runRecord
 * adds a finding open under 14).
 */
export type AuditOverride = { id: number; file: string; auditor: string; leadFile: string; lead: string; since: number | null; newer: string[]; blocks: boolean };

/**
 * A fail no auditor's later line passes: where, the line (`lead`: the lead's own, no auditor failed the check), whether
 * it blocks beyond the checks that always do, and the lead's own later line on that check, if there is one (`answered`:
 * only on a fail that blocks, which that line cannot clear).
 */
export type AuditFail = { id: number; file: string; auditor: string; lead: boolean; blocks: boolean; answered?: string };

export type AuditNotes = { files: string[]; asked: number[]; open: Array<{ id: number; state: string }>; elapsed: { used: number; box: number } | null; overridden: AuditOverride[]; failed: AuditFail[] };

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

/** When each auditor run of the agent ledger stopped (ms): its done time. */
function auditorStops(root: string): number[] {
  return readAgentRuns(root).flatMap((a) => {
    if (!isAuditorRun(a)) return [];
    const done = Date.parse(a.doneAt ?? '');
    return Number.isFinite(done) ? [done] : [];
  });
}

/** A notes line with its markdown emphasis dropped, as the check and Elapsed patterns read it. */
const plainLine = (raw: string) => raw.replace(/[`*_]/g, '');
/** A notes line as two copies of it are compared: emphasis dropped, whitespace collapsed. */
const sameLineKey = (raw: string) => plainLine(raw).replace(/\s+/g, ' ').trim();

/** The start time at the top of a notes text (the `date +%s` its auditor writes first; epoch seconds as written), or null. */
function notesStart(plain: string[]): string | null {
  return plain.filter((l) => l.trim()).slice(0, 4).map((l) => NOTES_START_RE.exec(l)?.[1]).find((s) => s !== undefined) ?? null;
}

/** A notes line's check id (one `known` takes; audit-checks.mts), state and the text before that state (its name), or null for a line that is no check's (NOTE_HEAD_RE, NOTE_STATE_RE). */
function checkLine(plain: string, known: (id: number) => boolean = isAuditCheck): { id: number; state: string; name: string } | null {
  const h = NOTE_HEAD_RE.exec(plain);
  const id = h ? Number(h[1]) : 0;
  if (!h || !known(id)) return null;
  const s = NOTE_STATE_RE.exec(h[2]);
  return s ? { id, state: stateOf(s[1]), name: h[2].slice(0, s.index) } : null;
}

/**
 * The copy of a notes file that its auditor left at its stop (the SubagentStop hook, hooks/subagent-stop.mts
 * keepAuditorNotes), or null: of the copies of that file whose start time and audited commit agree with the file now
 * (an unknown one agrees), the oldest. The file's own auditor stops first; a later copy of it, taken at another
 * auditor's stop because the file changed during that run, may hold lines the lead wrote meanwhile.
 */
function auditorCopy(copies: AuditStop[], rel: string, plain: string[]): AuditStop | null {
  const start = notesStart(plain);
  const commit = NOTES_COMMIT_RE.exec(plain.join('\n'))?.[1]?.toLowerCase() ?? null;
  let first: AuditStop | null = null;
  for (const c of copies) {
    if (c.file !== rel || (first && first.stoppedAt <= c.stoppedAt)) continue;
    const theirs = c.text.split(/\r?\n/).map(plainLine);
    const s = notesStart(theirs);
    if (start !== null && s !== null && s !== start) continue;
    if (!sameCommit(commit, NOTES_COMMIT_RE.exec(theirs.join('\n'))?.[1]?.toLowerCase() ?? null)) continue;
    first = c;
  }
  return first;
}

/**
 * When the auditor of a notes file with no copy stopped (ms): its start at the top of the notes plus the minutes of its
 * last "Elapsed:" line, or the agent ledger's newest auditor stop up to the file's last change, whichever is later; null
 * when neither says.
 * @param plain the file's lines, markdown emphasis dropped
 * @param end the index of its last "Elapsed:" line, or -1
 */
function auditorStop(plain: string[], end: number, mtimeMs: number, stops: number[]): number | null {
  const top = notesStart(plain);
  const used = end >= 0 ? Number(ELAPSED_RE.exec(plain[end])?.[1]) : NaN;
  const said = [...(top !== null && Number.isFinite(used) ? [Number(top) * 1000 + used * 60_000] : []), ...stops.filter((t) => t <= mtimeMs + STOP_SLACK_MS)];
  return said.length ? Math.max(...said) : null;
}

/**
 * The captures and run reports a notes line cites (as written) whose file was last changed after `since`: pictures,
 * and of the JSON files only a run's report (RUN_REPORT_RE), never a record or a script the lead may have just edited.
 */
function newerEvidence(root: string, line: string, since: number): string[] {
  const out = new Set<string>();
  for (const m of line.matchAll(CITED_FILE_RE)) {
    if (/\.json$/i.test(m[0]) && !RUN_REPORT_RE.test(m[0].replace(/\\/g, '/'))) continue;
    const file = path.isAbsolute(m[0]) ? m[0] : path.join(root, ...m[0].split(/[\\/]/));
    try {
      if (statSync(file).mtimeMs > since) out.add(m[0]);
    } catch {
      // not there: it shows nothing
    }
  }
  return [...out];
}

/** A notes line as a refusal quotes it: one line, at most 160 characters. */
const quoteLine = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > 160 ? `${t.slice(0, 159)}…` : t;
};

/**
 * What an audit's notes files say (notesFiles): per check its last line, read in that order, so a later line
 * (the follow-up auditor's, or one the lead added after running a check) replaces an earlier one. `asked`: the checks
 * the audit owes, every check for a first audit, a re-audit's `checks` (else the ids its notes name). `open`: each asked
 * check whose last line is not pass, fail or n/a ("not reached", "partial"), that has no line at all ("no line": an
 * auditor that stopped early often writes none), or that always blocks done and only the lead's own line passes (the
 * agent that built the game answers for no such check once an auditor ran). Nothing is asked when no notes file exists.
 * `elapsed`: the last "Elapsed: <m> of <box> min" line. `overridden`: each check an auditor failed whose last line, the
 * lead's, passes it (or calls it n/a). `failed`: each check whose last word is a fail, whoever wrote it, and each the
 * lead failed on a check that blocks, whatever the lead wrote after it, until an auditor's later line passes it.
 * Whose line is whose: with the copy of the file its auditor left at its stop (auditorCopy), the auditor's lines are
 * the lines of that copy, and a line of the file that is not in it is the lead's, wherever it sits and marked or not (a
 * line rewritten in place included). With no copy, a file's lines up to its last "Elapsed:" line, the last its auditor
 * writes, are the auditor's, and the lines below it and any line marked "(lead)" are the lead's (references/
 * done-audit.md, Record). One auditor's lines for a check merge, and a fail among them wins.
 */
export function auditNotes(root: string, round: number | null, { checks = null }: { checks?: number[] | null } = {}): AuditNotes {
  const dir = path.join(root, AUDIT_DIR);
  const last = new Map<number, string>();
  // per check: the auditors' word (a later file's auditor replaces an earlier one's), and the last line of all with
  // whether the lead wrote it
  const byAuditor = new Map<number, { state: string; file: string; line: string; since: number | null }>();
  const lastLine = new Map<number, { lead: boolean; file: string; line: string }>();
  // 14 is the one check whose own line says whether its fail blocks (a finding open, or only files not reviewed yet)
  const saysBlocks = (id: number, line: string) => id === REVIEW_CHECK && BLOCKS_RE.test(plainLine(line)) && !NOT_BLOCKS_RE.test(plainLine(line));
  const files: string[] = [];
  let elapsed: AuditNotes['elapsed'] = null;
  // a fail of the lead's own on a check that blocks, until an auditor's later line closes that check without one
  const leadFails = new Map<number, { file: string; line: string }>();
  // a line of a check that left the audit, by its number and name and whoever wrote it (past the budget the lead wrote
  // the record checks): an audit begun before the licenses had a check of their own
  let older = false;
  const retired = (plain: string) => {
    const c = checkLine(plain, () => true);
    return c !== null && isRetiredCheck(c.id, c.name);
  };
  let stops: number[] | null = null;
  let copies: AuditStop[] | null = null;
  for (const name of notesFiles(dir, round)) {
    const n = readNotes(path.join(dir, name));
    if (!n) continue;
    const rel = toPosix(path.join(AUDIT_DIR, name));
    files.push(rel);
    const lines = n.text.split(/\r?\n/);
    const plain = lines.map(plainLine);
    copies ??= readAuditStops(root);
    const copy = auditorCopy(copies, rel, plain);
    older ||= plain.some(retired);
    // the file's check lines in order, each with whether its auditor wrote it
    const entries: Array<{ id: number; state: string; line: string; auditor: boolean }> = [];
    // the auditor's own check lines: its copy's, else the file's lines that are the auditor's
    let own: Array<{ id: number; state: string; line: string }>;
    let since: number | null;
    if (copy) {
      own = copy.text.split(/\r?\n/).flatMap((raw) => {
        const c = checkLine(plainLine(raw));
        return c ? [{ ...c, line: raw }] : [];
      });
      // a line of the file is the auditor's while its copy holds it (each copy line answers for one line of the file)
      const left = new Map<string, number>();
      for (const o of own) left.set(sameLineKey(o.line), (left.get(sameLineKey(o.line)) ?? 0) + 1);
      for (let i = 0; i < plain.length; i++) {
        const c = checkLine(plain[i]);
        if (!c) continue;
        const k = sameLineKey(lines[i]);
        const held = left.get(k) ?? 0;
        if (held) left.set(k, held - 1);
        entries.push({ ...c, line: lines[i], auditor: held > 0 });
      }
      since = copy.stoppedAt;
    } else {
      // the auditor's last line: its last "Elapsed:" line that is no check's line (an interim one may come before)
      const end = plain.findLastIndex((l) => ELAPSED_RE.test(l) && !checkLine(l));
      for (let i = 0; i < plain.length; i++) {
        const auditor = !((end >= 0 && i > end) || LEAD_MARK_RE.test(plain[i]));
        const c = checkLine(plain[i]);
        if (c) entries.push({ ...c, line: lines[i], auditor });
      }
      own = entries.filter((e) => e.auditor);
      // the ledger is read once, and only for a file with an auditor's line
      if (own.length) stops ??= auditorStops(root);
      since = own.length && stops ? auditorStop(plain, end, n.mtimeMs, stops) : null;
    }
    for (const l of plain) {
      const e = ELAPSED_RE.exec(l);
      if (e) elapsed = { used: Number(e[1]), box: Number(e[2]) };
    }
    // the auditor's word per check: a fail among its lines wins, else its last line
    const said = new Map<number, { state: string; line: string }>();
    for (const o of own) if (said.get(o.id)?.state !== 'fail') said.set(o.id, { state: o.state, line: o.line });
    for (const [id, a] of said) byAuditor.set(id, { ...a, file: rel, since });
    for (const e of entries) {
      last.set(e.id, e.auditor && said.get(e.id)?.state === 'fail' ? 'fail' : e.state);
      lastLine.set(e.id, { lead: !e.auditor, file: rel, line: e.line });
      if (!e.auditor && e.state === 'fail' && (auditFailBlocks(e.id) || saysBlocks(e.id, e.line))) leadFails.set(e.id, { file: rel, line: e.line });
      else if (e.auditor && CLOSED_STATE.has(said.get(e.id)?.state ?? '')) leadFails.delete(e.id);
    }
  }
  // such an audit read the licenses under 8: it owes no line for them
  const under8 = older && byAuditor.has(8) && !last.has(LICENSE_CHECK);
  const asked = !files.length ? [] : round === null ? AUDIT_CHECK_IDS.filter((id) => !(under8 && id === LICENSE_CHECK)) : checks?.length ? [...checks] : [...last.keys()];
  // a check that blocks, passed by the lead alone: an auditor ran, and none closed it
  const leadAlone = (id: number) => auditFailBlocks(id) && byAuditor.size > 0 && lastLine.get(id)?.lead === true && last.get(id) !== 'fail' && !CLOSED_STATE.has(byAuditor.get(id)?.state ?? '');
  const open = asked.flatMap((id) => {
    const state = last.get(id) ?? NO_LINE;
    return !CLOSED_STATE.has(state) ? [{ id, state }] : leadAlone(id) ? [{ id, state: LEAD_ALONE }] : [];
  }).sort((x, y) => x.id - y.id);
  const overridden: AuditOverride[] = [];
  const failed: AuditFail[] = [];
  for (const [id, l] of lastLine) {
    // an auditor's own fail is read below
    if (byAuditor.get(id)?.state === 'fail') continue;
    const own = leadFails.get(id);
    if (last.get(id) === 'fail') failed.push({ id, file: l.file, auditor: quoteLine(l.line), lead: true, blocks: saysBlocks(id, l.line) });
    else if (own) failed.push({ id, file: own.file, auditor: quoteLine(own.line), lead: true, blocks: true, answered: quoteLine(l.line) });
  }
  for (const [id, a] of byAuditor) {
    if (a.state !== 'fail') continue;
    const l = lastLine.get(id);
    const now = last.get(id);
    const blocks = saysBlocks(id, a.line);
    if (now === 'fail') failed.push({ id, file: a.file, auditor: quoteLine(a.line), lead: false, blocks });
    else if (l?.lead && (now === 'pass' || now === 'n/a')) overridden.push({ id, file: a.file, auditor: quoteLine(a.line), leadFile: l.file, lead: quoteLine(l.line), since: a.since, newer: a.since === null ? [] : newerEvidence(root, l.line, a.since), blocks });
  }
  return { files, asked: asked.sort((x, y) => x - y), open, elapsed, overridden: overridden.sort((x, y) => x.id - y.id), failed: failed.sort((x, y) => x.id - y.id) };
}

/** Is a correctness-review finding open now, kept or unverified? A fail under check 14 blocks while one is. */
const findingOpen = (root: string) => reviewStatus({ cwd: root, git: false }).open.length > 0;

/** The text of the gap list in tech/verification.md ## Done audit: its last "Known gaps:" line, or the items below one that ends there; null with none. */
function verificationGaps(root: string, project: Record<string, unknown>): string | null {
  const page = readWikiPage(wikiRootFor(root, project), 'tech/verification.md');
  if (!page) return null;
  let inAudit = false;
  let level = 0;
  let gaps: string | null = null;
  let listing = false;
  for (const raw of String(page.body).replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const h = HEADING_RE.exec(raw);
    if (h) {
      if (inAudit && h[1].length <= level) inAudit = false;
      if (!inAudit && /^done audit\b/i.test(h[2])) [inAudit, level] = [true, h[1].length];
      listing = false;
      continue;
    }
    if (!inAudit) continue;
    const line = raw.replace(/[`*_]/g, '');
    const m = /^\s*(?:[-*+]\s+)?known gaps\s*:\s*(.*)$/i.exec(line);
    if (m) {
      gaps = m[1].trim();
      listing = !gaps;
    } else if (listing && /^\s*[-*+]\s+\S/.test(line)) {
      gaps = `${gaps ? `${gaps}; ` : ''}${line.replace(/^\s*[-*+]\s+/, '').trim()}`;
    } else {
      listing = false;
    }
  }
  return gaps;
}

/**
 * Whether a gap list names check `id`: "check 9", "checks 9 and 11", "checks 9-12", or an item that opens with the
 * number and then a colon, a dash or the check's name ("9: the banner…", "(9) …", "9 Evidence: …"; "9 seeds" is no check).
 */
function gapsName(gaps: string, id: number): boolean {
  for (const m of gaps.matchAll(/\bchecks?\s*#?((?:\d{1,2}(?:\s*[-–]\s*\d{1,2})?(?:\s*(?:,|&|\+|and)\s*)?)+)/gi)) {
    for (const part of m[1].split(/\s*(?:,|&|\+|and)\s*/)) {
      const r = /^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/.exec(part.trim());
      if (r && id >= Number(r[1]) && id <= Number(r[2] ?? r[1])) return true;
    }
  }
  return gaps.split(';').some((item) => new RegExp(`^\\s*(?:[-*+]\\s*)?\\(?${id}\\)?(?:\\s*(?:[:)—–-]|\\.(?!\\d))|\\s+[A-Z])`).test(item));
}

/**
 * Whether an auditor's fail that the lead's line passes still stands for a "Result: pass": always for a blocker (a check
 * whose fail always blocks, audit-checks.mts, or a 14 with a finding open: `blocks`), which only its fix and a fresh
 * auditor's re-audit clear, never a known gap; for the others, until the gap list of tech/verification.md names it or
 * the lead's line cites a capture or run report made after the auditor stopped.
 */
export function overrideStands(o: AuditOverride, gaps: string | null): boolean {
  if (auditFailBlocks(o.id) || o.blocks) return true;
  return !(gaps !== null && gapsName(gaps, o.id)) && !o.newer.length;
}

/** "HH:MM:SS UTC" of a time (ms), as the final note gives the auditor's stop. */
const utcTime = (ms: number) => `${new Date(ms).toISOString().slice(11, 19)} UTC`;

/** One overridden check as the record's output says it: the two lines and what clears it, or that it is cleared. */
function overrideText(o: AuditOverride, gaps: string | null) {
  const what = `check ${o.id}: the auditor failed it in ${o.file} ("${o.auditor}"), and a later line of the lead's in ${o.leadFile} passes it ("${o.lead}")`;
  const reaudit = `its fix gets a fresh auditor (/pixelriver:done-audit with {"recheck": "<the fix>", "checks": [${o.id}], "round": <k>}, recorded with --round <k>), never the lead's pass`;
  if (auditFailBlocks(o.id)) return `${what}: that fail blocks done, so ${reaudit}`;
  if (o.blocks) return `${what}: that fail blocks done (a kept or unverified finding open, or the auditor's line says it blocks), never a known gap, so ${reaudit}`;
  if (gaps !== null && gapsName(gaps, o.id)) return `${what}; the Known gaps: line names it`;
  if (o.newer.length) return `${what}; it cites ${o.newer.join(', ')}, made after the auditor stopped${o.since === null ? '' : ` at ${utcTime(o.since)}`}`;
  return `${what}: it stands. Name it on the Known gaps: line of tech/verification.md ## Done audit ("Known gaps: check ${o.id}: <what the auditor found>"), or fix it and cite on your line a capture or run report made after the auditor stopped${o.since === null ? ' (when it stopped is not recorded: no copy of its notes from its stop in .pixelriver/audit/at-stop.jsonl, no start time at the top of its notes with an Elapsed line, and no auditor stop in .pixelriver/agents.jsonl, so only the Known gaps: line clears it)' : ` (${utcTime(o.since)})`}`;
}

/** The refusal for a "Result: pass" over an auditor's fail that still stands. */
function overrideRefusal(standing: AuditOverride[], gaps: string | null) {
  return `pixelriver critic record --audit refused: tech/verification.md ## Done audit ends "Result: pass", but an auditor's fail stands under a later pass of the lead's (pixelriver-build references/done-audit.md, Record): ${standing.map((o) => overrideText(o, gaps)).join('; ')}. Then record again`;
}

/**
 * Whether a fail that no later line clears stands for a "Result: pass": always for a blocker (as
 * overrideStands), which only its fix and a fresh auditor's re-audit clear; for the others, until the gap list of
 * tech/verification.md names it.
 */
export function failStands(f: AuditFail, gaps: string | null): boolean {
  return auditFailBlocks(f.id) || f.blocks || !(gaps !== null && gapsName(gaps, f.id));
}

/** One fail that no later line passes, as the record's output says it: its line and what clears it. */
function failText(f: AuditFail, gaps: string | null) {
  const what = `check ${f.id}: ${f.lead ? `the lead's own line in ${f.file} fails it` : `the auditor failed it in ${f.file}`} ("${f.auditor}"), and ${f.answered ? `only the lead's own later line answers it ("${f.answered}")` : 'no later line passes it'}`;
  const reaudit = `fix it and give the fix a fresh auditor (/pixelriver:done-audit with {"recheck": "<the fix>", "checks": [${f.id}], "round": <k>}, recorded with --round <k>)`;
  if (auditFailBlocks(f.id)) return `${what}: that fail blocks done, so ${reaudit}`;
  if (f.blocks) return `${what}: that fail blocks done (a kept or unverified finding open, or the auditor's line says it blocks), never a known gap, so ${reaudit}`;
  if (gaps !== null && gapsName(gaps, f.id)) return `${what}; the Known gaps: line names it`;
  return `${what}: it stands. Name it on the Known gaps: line of tech/verification.md ## Done audit ("Known gaps: check ${f.id}: <what the auditor found>"), or fix it and add your line below the auditor's Elapsed line ("- ${f.id} <name> (lead): pass — <a capture or run report made after the auditor stopped>")`;
}

/** The refusal for a "Result: pass" while a fail that no later line passes still stands. */
function failRefusal(standing: AuditFail[], gaps: string | null) {
  return `pixelriver critic record --audit refused: tech/verification.md ## Done audit ends "Result: pass", but a fail stands (pixelriver-build references/done-audit.md, Record): ${standing.map((f) => failText(f, gaps)).join('; ')}. Then record again`;
}

/** "checks 9, 10 not reached and 14 partial in .pixelriver/audit/notes.md (the auditor used 3 of its 15 min)". */
function notReachedText(n: AuditNotes) {
  const by = new Map<string, number[]>();
  for (const c of n.open) by.set(c.state, [...(by.get(c.state) ?? []), c.id]);
  const parts = [...by].map(([state, ids]) => `${ids.join(', ')} ${state === NO_LINE ? 'with no line (never reported)' : state}`);
  const time = n.elapsed ? ` (the auditor used ${n.elapsed.used} of its ${n.elapsed.box} min)` : '';
  return `${n.open.length === 1 ? 'check' : 'checks'} ${parts.join(' and ')} in ${n.files.join(' and ')}${time}`;
}

const RUN_THE_REST = 'A pass needs every check run, each with its own line in the notes: give those checks to one more fresh auditor, for them only, with the same box (its notes file: the first one\'s name with -2, as notes-2.md); then record again';

/** The refusal for a done audit recorded as a pass while its notes have checks not reached. */
function auditPassRefusal(n: AuditNotes) {
  return `pixelriver critic record --audit refused: tech/verification.md ## Done audit ends "Result: pass", but ${notReachedText(n)}. ${RUN_THE_REST}. Until then the audit is incomplete: write "Result: fail (checks not reached: ${n.open.map((c) => c.id).join(', ')})" and record it so`;
}

/** The last overall "Result:" of tech/verification.md ## Done audit ("pass", "fail", "pass with exceptions"), or null. */
function verificationResult(root: string, project: Record<string, unknown>): string | null {
  const page = readWikiPage(wikiRootFor(root, project), 'tech/verification.md');
  return page ? auditRecord(page.body).result : null;
}

/** --checks 2,5 (a re-audit: the checks it was asked for), or null when not given. */
function checksFlag(flags: Record<string, unknown>): number[] | null {
  const raw = str(flags, 'checks');
  if (raw === undefined) return null;
  if (flags.audit !== true || flags.round === undefined) usage('--checks goes with --audit --round <k>: the checks a re-audit was asked for');
  const ids = raw.split(/[\s,]+/).filter(Boolean).map(Number);
  if (!ids.length || !ids.every(isAuditCheck)) usage(`--checks takes the audit's check numbers, comma-separated: ${AUDIT_CHECK_IDS.join(', ')} (got "${raw}")`);
  return [...new Set(ids)];
}

/** What `critic record` takes from the game's records for a flag not given, and where each came from (the output names it). */
type RecordDefaults = { mode: string | null; modeFrom: string | null; fallback: string | null; agents: number | null; taken: string[] };

/** A critic round's or done audit's record as `critic record` reads it back: where it is, when, its mode and fallback. */
type PastRecord = { rel: string; at: number; mode: string; fallback: string | null };

/**
 * The build's newest critic round or done audit record (by its `at`) other than `except`, the one being written; null
 * when there is none.
 */
function lastRecord(root: string, except: string): PastRecord | null {
  const files = [path.join(root, AUDIT_DIR, 'record.json')];
  for (const dir of [path.join(root, PACKET_DIR), path.join(root, AUDIT_DIR)]) {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      names = []; // no rounds yet
    }
    for (const n of names) if (/^r\d+$/.test(n)) files.push(path.join(dir, n, 'record.json'));
  }
  let best: PastRecord | null = null;
  for (const file of files) {
    // a record is never read through a symbolic link or junction below .pixelriver, as writeRecord never writes through one
    if (path.resolve(file) === path.resolve(except) || linkBelowScratch(file)) continue;
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      continue; // none there, or not a record
    }
    if (!isRecord(data) || !isRecord(data.orchestration)) continue;
    const { mode, fallbackReason } = data.orchestration;
    const at = typeof data.at === 'string' ? Date.parse(data.at) : NaN;
    if (typeof mode !== 'string' || !ORCHESTRATION_MODES.includes(mode) || !Number.isFinite(at) || (best && best.at >= at)) continue;
    const fallback = typeof fallbackReason === 'string' && fallbackReason.trim() ? fallbackReason.replace(/\s+/g, ' ').trim() : null;
    best = { rel: toPosix(path.relative(root, file)), at, mode, fallback };
  }
  return best;
}

/** How many auditor runs (isAuditorRun: by role or agent type) in the agent ledger started at or after `since` and finished. */
function ledgerAuditorRuns(root: string, since: number): number {
  let n = 0;
  for (const a of readAgentRuns(root)) {
    if (!isAuditorRun(a)) continue;
    const start = Date.parse(a.startedAt ?? '');
    const done = Date.parse(a.doneAt ?? '');
    if (Number.isFinite(start) && Number.isFinite(done) && start >= since && done >= start) n += 1;
  }
  return n;
}

/**
 * The orchestration flags `critic record` was not given, from the game's own records: --mode from pixelriver/project.json
 * `orchestration.mode` (workflow, subagents or single, the build's recorded way to fan out; auto says nothing), else
 * from the build's last critic round or done audit record (lastRecord); --fallback for subagents or single from the
 * record that gave that mode (project.json's mode is itself the reason: why not a workflow); and for subagents,
 * --agents from .pixelriver/agents.jsonl: for a critic round the critic runs started since its packet, for a done audit
 * the auditor runs started since that last record, finished. `given` holds the flags given, which always win.
 */
function recordDefaults(root: string, { audit, round, given }: { audit: boolean; round: number | null; given: { mode: string | null; agents: number | null; fallback: string | null } }): RecordDefaults {
  const o = readProject(root).orchestration;
  const recorded = isRecord(o) && typeof o.mode === 'string' && ORCHESTRATION_MODES.includes(o.mode) ? o.mode : null;
  const by = isRecord(o) && typeof o.by === 'string' && o.by.trim() ? `, chosen by ${o.by.trim().slice(0, 40)}` : '';
  const last = lastRecord(root, recordFile(root, { kind: audit ? 'audit' : 'critic', round }));
  const taken: string[] = [];
  let mode = given.mode;
  let modeFrom: string | null = null;
  if (mode === null && recorded) [mode, modeFrom] = [recorded, 'pixelriver/project.json orchestration.mode'];
  else if (mode === null && last) [mode, modeFrom] = [last.mode, `${last.rel}, the build's last record`];
  if (modeFrom) taken.push(`--mode ${mode} (${modeFrom})`);
  let fallback = null;
  if (given.fallback === null && mode !== null && mode !== 'workflow') {
    if (mode === recorded) {
      fallback = `orchestration.mode ${recorded} in pixelriver/project.json${by}`;
      taken.push(`--fallback "${fallback}"`);
    } else if (last?.fallback && mode === last.mode) {
      fallback = last.fallback;
      taken.push(`--fallback "${fallback}" (${last.rel})`);
    }
  }
  let agents = null;
  if (given.agents === null && mode === 'subagents' && !audit && round !== null) {
    const runs = ledgerCriticRuns(root, round)?.length ?? 0;
    if (runs > 0) {
      agents = runs;
      taken.push(`--agents ${runs} (${count(runs, 'critic run')} since the packet in .pixelriver/agents.jsonl)`);
    }
  } else if (given.agents === null && mode === 'subagents' && audit) {
    const runs = ledgerAuditorRuns(root, last?.at ?? -Infinity);
    if (runs > 0) {
      agents = runs;
      taken.push(`--agents ${runs} (${count(runs, 'auditor run')}${last ? ` since ${last.rel}` : ''} in .pixelriver/agents.jsonl)`);
    }
  }
  return { mode, modeFrom, fallback, agents, taken };
}

/**
 * The orchestration `critic record` writes, or a refusal (exit 2) that names every flag still missing at once, never one
 * per call: --mode, --agents (single is 1) and, for anything but a workflow, --fallback. `from`: where a --mode not given
 * came from.
 */
function recordFlags(what: string, { mode, agents, fallback, from }: { mode: string | null; agents: number | null; fallback: string | null; from: string | null }): { mode: string; agents: number; fallback: string | null } {
  const n = agents ?? (mode === 'single' ? 1 : null);
  const need: string[] = [];
  if (mode === null) need.push(`--mode ${ORCHESTRATION_MODES.join('|')}: how the ${what} ran`);
  if (n === null && mode !== 'single') need.push(`--agents <n>: how many agents ran${mode === 'workflow' ? " (a workflow's result says it as orchestration.agents)" : mode === null ? " (not with single, which is 1; a workflow's result says it as orchestration.agents)" : ''}`);
  if (fallback === null && mode !== 'workflow') need.push(`--fallback "<why not a workflow>"${mode === null ? ' with subagents or single' : ''} (e.g. "workflows not opted in", "no workflow tool on this host")`);
  if (mode === null || n === null || need.length) usage(`${mode === null ? 'pixelriver critic record' : `--mode ${mode}${from ? ` (${from})` : ''}`} needs ${need.join('; ')}`);
  if (mode === 'single' && n !== 1) usage(`--mode single is 1 agent (got --agents ${n}): drop --agents, or use --mode subagents --agents ${n}`);
  return { mode, agents: n, fallback };
}

function runRecord({ argv, flags, cwd }: Pick<CommandContext, 'argv' | 'flags' | 'cwd'>) {
  if (argv.length) usage(`Unexpected argument${argv.length === 1 ? '' : 's'}: ${argv.join(' ')}`);
  const audit = flags.audit === true;
  const what = audit ? 'done audit' : 'critic round';
  const round = intFlag(flags, 'round', 1, 99, audit ? 'the re-audit number; leave it out for the first audit' : 'the critic round');
  if (!audit && round === null) usage('pixelriver critic record needs --round <n> (the critic round) or --audit (the done audit), plus --mode workflow|subagents|single');
  const given = { mode: str(flags, 'mode') ?? null, agents: intFlag(flags, 'agents', 1, 1000, 'how many agents ran'), fallback: str(flags, 'fallback')?.trim() || null };
  if (given.mode !== null && !ORCHESTRATION_MODES.includes(given.mode)) usage(`--mode must be ${ORCHESTRATION_MODES.join(', ')} (got "${given.mode}")`);
  const root = findProjectRoot(cwd);
  const isProject = existsSync(path.join(root, PROJECT_FILE));
  // a flag not given comes from the game's records when they say it (read only then); the output names each one taken
  const unset = given.mode === null || (given.fallback === null && given.mode !== 'workflow') || (given.agents === null && given.mode !== 'single');
  const d: RecordDefaults = isProject && unset ? recordDefaults(root, { audit, round, given }) : { mode: given.mode, modeFrom: null, fallback: null, agents: null, taken: [] };
  const { mode, agents, fallback } = recordFlags(what, { mode: d.mode, agents: given.agents ?? d.agents, fallback: given.fallback ?? d.fallback, from: d.modeFrom ? `from ${d.modeFrom}` : null });
  const handoff = handoffFlags(flags, audit);
  if (!isProject) {
    throw new CliError(`no pixelriver/project.json in ${root} or above: pixelriver critic record writes into the game's .pixelriver/`, 1, { error: { code: 'not-a-project', fix: 'run it in the game folder, or pass --cwd <game folder>' } });
  }
  const kind = audit ? 'audit' : 'critic';
  let open: AuditNotes['open'] = [];
  let notes: AuditNotes | null = null;
  let gaps: string | null = null;
  let standing: AuditOverride[] = [];
  let failing: AuditFail[] = [];
  let uncleared: ReturnType<typeof notCleared> = [];
  if (audit) {
    const project = readProject(root);
    const stage = typeof project.stage === 'string' ? project.stage : null;
    if (stage !== 'finishing' && stage !== 'done') throw new CliError(auditStageRefusal(stage), 1, { error: { code: 'audit-before-finishing', fix: 'pixelriver project set stage=finishing, then run the done audit' } });
    notes = auditNotes(root, round, { checks: checksFlag(flags) });
    open = notes.open;
    const claimed = verificationResult(root, project);
    if (auditConflict(claimed, open.length)) throw new CliError(auditPassRefusal(notes), 1, { error: { code: 'audit-incomplete', fix: 'run the checks not reached, then record again' } });
    if (notes.overridden.length || notes.failed.length) {
      gaps = verificationGaps(root, project);
      // a 14 fail blocks while a finding is open, whatever its line says
      if ([...notes.overridden, ...notes.failed].some((o) => o.id === REVIEW_CHECK) && findingOpen(root)) {
        notes.overridden = notes.overridden.map((o) => (o.id === REVIEW_CHECK ? { ...o, blocks: true } : o));
        notes.failed = notes.failed.map((f) => (f.id === REVIEW_CHECK ? { ...f, blocks: true } : f));
      }
    }
    // an auditor's fail that a lead's line turned to pass: a "Result: pass" stands on it only once the gap is named or a
    // newer capture shows the fix (a blocker: once a fresh auditor's re-audit passes it)
    standing = notes.overridden.filter((o) => overrideStands(o, gaps));
    if (auditConflict(claimed, standing.length)) throw new CliError(overrideRefusal(standing, gaps), 1, { error: { code: 'audit-fail-overridden', fix: 'name each on the Known gaps: line, cite a capture made after the auditor stopped, or re-audit a blocker with a fresh auditor; then record again' } });
    // a fail no line answered, the lead's own included: the same, except that no line can cite a newer capture
    failing = notes.failed.filter((f) => failStands(f, gaps));
    if (auditConflict(claimed, failing.length)) throw new CliError(failRefusal(failing, gaps), 1, { error: { code: 'audit-fail-standing', fix: 'fix each and give the fix a fresh auditor (a fail that does not block may be named on the Known gaps: line instead); then record again' } });
    // whatever the lines say: a shipped file that is not cleared is no pass
    uncleared = notCleared(root, project);
    if (auditConflict(claimed, uncleared.length)) throw new CliError(`pixelriver critic record --audit refused: tech/verification.md ## Done audit ends "Result: pass", but the game has ${count(uncleared.length, 'license problem')}, which blocks done whatever the notes say (check ${LICENSE_CHECK}): ${unclearedText(uncleared)}`, 1, { error: { code: 'audit-licenses', fix: `make each again on a plan or a source that is cleared, or ${TAKE_OUT} (pixelriver services licenses lists them), then give check 16 a fresh auditor and record again` } });
  }
  // the record keeps the fails that stand, so lint holds a "Result: pass" written after it (done-audit-overridden)
  const kept = standing.map((o) => ({ id: o.id, file: o.file, auditor: o.auditor, leadFile: o.leadFile, lead: o.lead }));
  const keptFails: RecordedFail[] = failing.map((f) => ({ id: f.id, file: f.file, auditor: f.auditor, ...(f.lead ? { by: 'lead' as const } : {}) }));
  const unlicensed = uncleared.length > 0 && ![...kept, ...keptFails].some((f) => f.id === LICENSE_CHECK);
  if (unlicensed) keptFails.push({ id: LICENSE_CHECK, file: 'pixelriver services licenses', auditor: `${count(uncleared.length, 'license problem')}: ${unclearedText(uncleared)}`, by: 'licenses' });
  const { file, record } = writeRecord(root, { kind, round, orchestration: { mode, agents, fallbackReason: fallback?.trim() || null }, handoff, notReached: open.map((c) => c.id), checks: notes?.asked ?? [], overridden: kept, failed: keptFails });
  const rel = path.relative(root, file).split(path.sep).join('/');
  const lines = [`recorded ${orchestrationText({ kind, round, ...record.orchestration })} -> ${rel} (pixelriver status lists it)`];
  if (d.taken.length) lines.push(`  from the game's records, as no flag gave them: ${d.taken.join(', ')}; give the flag to record otherwise`);
  if (notes && !notes.files.length) lines.push(`  no audit notes found (${toPosix(path.join(AUDIT_DIR, round === null ? 'notes.md' : 'reaudit-<commit>.md'))}): nothing shows which checks ran; an auditor writes one line per check there`);
  if (notes && open.length) lines.push(`  incomplete: ${notReachedText(notes)}: the audit is no pass until they run. ${RUN_THE_REST}; the record until then ends "Result: fail (checks not reached: ${open.map((c) => c.id).join(', ')})"`);
  // an auditor's fail under a later pass of the lead's is said, cleared or not: a record that does not end "Result: pass" is written anyway
  for (const o of notes?.overridden ?? []) lines.push(`  ${overrideText(o, gaps)}${standing.includes(o) ? `; recorded as standing in ${rel}: lint done-audit-overridden holds a "Result: pass" until a later record clears it` : ''}`);
  for (const f of failing) lines.push(`  ${failText(f, gaps)}; recorded as standing in ${rel}: lint done-audit-overridden holds a "Result: pass" until a later record clears it`);
  if (unlicensed) lines.push(`  check ${LICENSE_CHECK}: the game has ${count(uncleared.length, 'license problem')}, which blocks done whatever the notes say: ${unclearedText(uncleared)}; recorded as standing in ${rel}: lint done-audit-overridden holds a "Result: pass" until a later record clears it`);
  // the scoped extra round: its durable mark in polish/juice.md ("Scoped round: …"), from the packet's window.extra.dims
  const scopedDims = audit || round === null ? null : scopedRoundDims(root, round);
  if (scopedDims && round !== null) lines.push(markScopedRound(root, readProject(root), round, scopedDims).text);
  // a look check made while building: its durable mark, so it uses up none of the critic pass's rounds
  const filmed = round !== null && existsSync(path.join(root, PACKET_DIR, `r${round}`, 'packet.json'));
  const looked = audit || round === null ? null : markLookRound(root, readProject(root), round, { look: !filmed && newestIsLookCheck(root, readProject(root), round) });
  if (looked) lines.push(looked);
  for (const c of record.critics ?? []) lines.push(c.missing ? `  ${c.file}: no handoff (Depth: …; ending: seen | not seen, Top fun issue: …, Top bug: …, Own run: …): ask that critic, or log the round without it and say so` : `  ${c.file ?? '--depth'}: ${handoffText(c)}`);
  // critics that scored the play dimensions without playing: said, never silent
  if (!audit && round !== null && record.critics) lines.push(...criticPlayWarnings(root, round, record.critics));
  if (record.critics && !record.critics.length && existsSync(path.join(root, PACKET_DIR, `r${round}`, 'packet.json'))) lines.push('  no critic handoff found (no scores file in the packet): pass --depth "<furthest point>" --ending seen|not-seen --top-fun "<…>" --top-bug "<…>" for a critic that wrote none');
  // each override's verdict beside the record's own `overridden` (the standing ones as record.json keeps them)
  const overrides = (notes?.overridden ?? []).map((o) => ({ id: o.id, stands: overrideStands(o, gaps) }));
  return { data: { ...record, file: rel, ...(overrides.length ? { overrides } : {}) }, text: lines.join('\n') };
}
