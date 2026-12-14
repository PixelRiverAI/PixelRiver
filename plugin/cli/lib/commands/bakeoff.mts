// `pixelriver bakeoff <new|add|review|wait|pick|show|retire|drop>`: several sources make one aspect of the game, the
// candidates are judged blind by an agent judge (a model call or a fresh claude/codex session, never the working
// agent), the user in the game's Home page, or both, and the winner is recorded in pixelriver/project.json and the wiki.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from '../guards.mts';
import { ownerLink } from '../home-link.mts';
import { CliError, count, usage } from '../output.mts';
import { retireAssets } from '../services/provenance.mts';
import { loadCards } from '../services/cards.mts';
import { servicesStatus, untrustedRoots } from '../services/detect.mts';
import { projectRootOf } from '../services/extend.mts';
import { pixelriverHome } from '../services/home.mts';
import { commandBackend, envBackend, osBackend } from '../services/keystore.mts';
import { parseDuration, visibleText } from '../services/pages.mts';
import { AUDIO_KINDS, REVIEWERS, addCandidate, checkReviewable, currentBakeoff, dropBakeoff, newBakeoff, pickBakeoff, requireProject as requireProjectRoot, reviewBakeoff, runnerLive, showBakeoff } from '../services/bakeoff.mts';
import type { PictureNote, ReviewRecord } from '../services/bakeoff.mts';
import type { CommandContext, CommandResult } from './index.mts';

/** Flags that never take a value (registered in commands/index.mts). */
export const BAKEOFF_BOOLEANS = Object.freeze(['browser']);
/** Flags that take a list of paths: every token after them up to the next option. */
const LIST_FLAGS = Object.freeze(['files', 'evidence']);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
const WAIT_DEFAULT_MS = 10 * 60 * 1000;
const WAIT_POLL_MS = 250;
type BakeoffContext = CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> };
/** A decision as bakeoff.json records it (the parts these lines print). */
type Decision = { label?: unknown; source?: unknown; decidedBy?: unknown; page?: unknown; assetPage?: unknown; warning?: unknown; settled?: unknown; tie?: unknown; runs?: unknown };
/** A file of a candidate as bakeoff.json records it: where it came from and its copy in the bake-off folder. */
type CandidateFile = { from?: unknown; path?: unknown };
type Candidate = { label?: unknown; files?: unknown };
type Failure = { judge?: unknown; host?: unknown; error?: unknown };


const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const plain = (s: unknown, max = 200) => visibleText(String(s ?? '').replace(/\s+/g, ' ')).slice(0, max);
/** `decidedBy` as it is printed: the person is "the user"; an agent keeps its id. */
const byWord = (by: unknown) => (by === 'human' || String(by).startsWith('both:') ? 'the user' : by);

/** A flag that some bakeoff subcommand takes a value for (no flag is a value flag in one subcommand and a boolean in another). */
type ValueFlag = 'agent-judge' | 'brief' | 'by' | 'criteria' | 'evidence' | 'files' | 'kind' | 'label' | 'reviewer' | 'run' | 'seed' | 'source' | 'target' | 'timeout' | 'why';
/** The flags once checkFlags has passed them: a value flag that is given is a non-empty string. */
type CheckedFlags = Record<string, string | boolean> & Partial<Record<ValueFlag, string>>;

/** Refuses a flag the subcommand does not take, and a value flag given without a value. */
function checkFlags(flags: Record<string, string | boolean>, { values = [], booleans = [] }: { values?: string[]; booleans?: string[] }, sub: string): asserts flags is CheckedFlags {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if (values.includes(name)) {
      if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
      continue;
    }
    const allowed = [...values, ...booleans].map((f) => `--${f}`);
    usage(`pixelriver bakeoff ${sub} does not take --${plain(name, 40)}${allowed.length ? ` (it takes ${allowed.join(', ')} and --json)` : ' (only --json)'}`);
  }
}

/**
 * `--files a.png b.png --evidence s.png`: the values of each list flag in argv order (every token after the flag up
 * to the next option), and how many of them `parseArgs` saw as positionals (all but the first of each run).
 */
export function listFlags(rawArgv: unknown, names: readonly string[] = LIST_FLAGS): Record<string, string[]> & { extra: number } {
  const out: Record<string, string[]> = Object.fromEntries(names.map((n): [string, string[]] => [n, []]));
  let extra = 0;
  let current: string | null = null; // the list flag whose values follow
  let taken = false; // parseArgs already took one value for it (`--files a` or `--files=a`), so the rest are positionals
  for (const tok of Array.isArray(rawArgv) ? rawArgv : []) {
    if (tok === '--') break;
    if (typeof tok !== 'string') continue;
    if (tok.startsWith('--') && tok.length > 2) {
      const eq = tok.indexOf('=');
      const name = tok.slice(2, eq < 0 ? undefined : eq);
      current = names.includes(name) ? name : null;
      taken = false;
      if (current && eq >= 0) {
        if (tok.slice(eq + 1)) out[current].push(tok.slice(eq + 1));
        taken = true;
      }
      continue;
    }
    if (/^-[A-Za-z]$/.test(tok)) {
      current = null;
      continue;
    }
    if (!current) continue;
    out[current].push(tok);
    if (taken) extra += 1;
    taken = true;
  }
  return Object.assign(out, { extra }); // a spread of a Record drops its index signature in tsc, so the type needs this form
}

/** The project around ctx.cwd, or `not-a-project`. */
export const requireProject = (ctx: { cwd: string }) => requireProjectRoot(projectRootOf(ctx.cwd));

const aspectArg = (ctx: BakeoffContext, form: string) => {
  const [aspect, ...extra] = ctx.argv;
  if (!aspect) usage(`usage: ${form}`);
  return { aspect, extra };
};
const cardsFor = (ctx: BakeoffContext, root: string) => ctx.deps?.cards ?? loadCards({ home: pixelriverHome(ctx.env ?? process.env), projectRoot: root });

/** A run candidate's recipe, revision, preset, variants and run, in words. */
const runWords = (r: { id: string; recipe: string; revision: number; preset: string | null; variants: Record<string, string> }) => {
  const variants = Object.keys(r.variants).sort().map((step) => `${step}=${r.variants[step]}`);
  return `recipe ${plain(r.recipe, 40)} revision ${r.revision}, ${r.preset !== null ? `preset ${plain(r.preset, 40)}` : 'no preset'}${variants.length ? `, variants ${plain(variants.join(' '), 200)}` : ''} · run ${plain(r.id, 40)}`;
};

function renderShow(s: ReturnType<typeof showBakeoff>) {
  const lines = [`bake-off ${s.aspect} (${s.status}) · ${s.bakeoff}`, `brief: ${plain(s.brief, 300)}`, `criteria: ${s.criteria.map((c: unknown) => plain(c, 80)).join('; ')}`, `target: ${s.target ? plain(s.target.from) : 'none'}`];
  lines.push(s.candidates.length ? 'candidates:' : 'candidates: none yet (pixelriver bakeoff add)');
  for (const c of s.candidates) {
    lines.push(`  ${c.label.padEnd(14)} ${plain(c.source, 60).padEnd(26)} ${count(c.files, 'file')}, ${count(c.evidence, 'screenshot')}${c.commercialClear ? '' : '  [NOT commercial-clear]'}\n      license: ${plain(c.license, 300)}`);
    if (c.run) lines.push(`      ${runWords(c.run)}`);
  }
  for (const r of s.reviews) {
    const agent = r.agent?.pick ? `agent ${plain(r.agent.judge?.id)} picks ${r.agent.pick} (${r.agent.pickLabel})${r.agent.tie ? ', a tie' : ''}` : r.agent ? `no agent verdict (${count(r.agent.failures?.length ?? 0, 'judge')} failed)` : '';
    const state = r.status === 'judging' ? `judging (${r.running ? `running, pid ${r.runner?.pid ?? '?'}` : 'stopped: review again to restart it'})` : r.status;
    const notes = notesOf(r);
    lines.push(`review ${r.id ?? '-'} · ${state} · reviewer ${r.reviewer?.resolved ?? '-'}${r.blind ? ` · ${Object.entries(r.blind).map(([k, v]) => `${k}=${v}`).join(' ')}` : ''}${agent ? ` · ${agent}` : ''}${r.human ? ` · user picks ${r.human.pick ?? 'tie'}` : ''}${notes.length ? ` with ${count(notes.length, 'note')} on pictures` : ''}`);
    for (const n of notes) lines.push(`  note on ${plain(n.file, 80)} (${plain(n.picture, 40)}): "${plain(n.text, 100)}"`);
  }
  if (s.decision) lines.push(`decision: ${s.decision.label} (${plain(s.decision.source, 80)}), decided by ${plain(byWord(s.decision.decidedBy), 60)}${s.decision.tie ? ', a tie' : ''}${s.decision.page ? ` · ${s.decision.page}` : ''}`);
  return lines.join('\n');
}

const failureText = (failures: Failure[] | null | undefined) => (failures ?? []).map((f) => `${f.judge}${f.host ? ` (${plain(f.host, 20)})` : ''}: ${plain(f.error, 120)}`).join('; ');

/** How a judged tie was settled, in words (bakeoff.json `decision.settled`). */
const settledText = (d: Decision) => {
  const s = isRecord(d.settled) ? d.settled : null;
  if (s?.by === 're-judge') return ' (the first two runs tied; a third run settled it)';
  if (s?.by === 'higher-mean') {
    const third = s.rejudge === 'failed' ? 'a third run could not be judged' : 'also after a third run';
    return ` (a tie, ${third}: settled by the higher-mean rule, ${plain(s.from, 80)}: among the candidates a run ranked first, ${Array.isArray(s.among) ? s.among.map((l) => plain(l, 4)).join(', ') : '?'}, the higher mean)`;
  }
  return '';
};

/** The user's notes on pictures a review keeps (bakeoff.json `human.notes`, from a pick or a tie sent from the Home page). */
const notesOf = (review: Partial<Pick<ReviewRecord, 'human'>> | null | undefined): PictureNote[] => (Array.isArray(review?.human?.notes) ? review.human.notes.filter(isRecord) : []);
/** Those notes as lines under `lead`: the candidate (blind letter and label), the picture, its file and where it came from, then the user's words. */
const notesText = (notes: PictureNote[], lead: string) =>
  (notes.length ? `\n${lead}\n${notes.map((n) => `  ${plain(n.blind, 4)} (${plain(n.label, 40)}), ${plain(n.picture, 40)}: ${plain(n.file, 80)}, from ${plain(n.from, 200)}: "${plain(n.text, 2000)}"`).join('\n')}` : '');

/** Who a choice the pick wrote into a run is by, in words. */
const CHOICE_BY: Readonly<Record<string, string>> = Object.freeze({ person: "the user's", agent: "the agent's, under the approval rule", 'stand-in': "a stand-in's for the user" });
/** A list of records from bakeoff.json as written (not validated on read): its records only. */
const records = (v: unknown) => (Array.isArray(v) ? v.filter(isRecord) : []);

/**
 * What a pick did to the candidates' recipe runs (bakeoff.json `decision.runs`), as lines: the approvals and cancels
 * it wrote, the results that wait for the user, the runs left as they were, then each next command on a line of its own
 * (the one that ships the approved result first).
 */
function runLines(runs: unknown): string[] {
  if (!isRecord(runs)) return [];
  const choices = records(runs.choices);
  const approvals = choices.filter((c) => c.kind === 'approve');
  const cancels = choices.filter((c) => c.kind === 'cancel');
  const lines = [];
  if (approvals.length) lines.push(`approved: ${approvals.map((c) => `result ${plain(c.result, 40)} of run ${plain(c.run, 40)} (${CHOICE_BY[String(c.by)] ?? plain(c.by, 20)})`).join(', ')}`);
  for (const w of records(runs.waits)) lines.push(`waits for the user: result ${plain(w.result, 40)} of run ${plain(w.run, 40)} (${plain(w.why, 200)}); the pick wrote no approval for it`);
  if (cancels.length) lines.push(`cancelled (lost the bake-off; receipts kept): run ${cancels.map((c) => plain(c.run, 40)).join(', ')}`);
  for (const l of records(runs.left)) lines.push(`left as it was: run ${plain(l.run, 40)} (${plain(l.why, 200)})`);
  for (const n of Array.isArray(runs.next) ? runs.next : []) lines.push(`next: ${plain(n, 400)}`);
  return lines;
}

const decisionText = (aspect: string, d: Decision) =>
  [`${aspect}: ${d.label} (${plain(d.source, 80)}) wins; decided by ${plain(byWord(d.decidedBy), 60)}${settledText(d)}.${d.page ? ` Decision page: ${d.page}.` : ''}${d.assetPage ? ` Asset page: ${d.assetPage} (draft: list the shipped files and fill its Integration from the running game; pixelriver wiki lint requires it before done).` : ''}${d.warning ? ` warning: ${plain(d.warning)}` : ''}`, ...runLines(d.runs)].join('\n');

// ------------------------------------------------------------------------------------------- subcommands

function newCommand(ctx: BakeoffContext) {
  checkFlags(ctx.flags, { values: ['brief', 'criteria', 'target', 'kind'] }, 'new');
  const { aspect, extra } = aspectArg(ctx, 'pixelriver bakeoff new <aspect> --brief "<what is needed>" [--criteria "c1; c2"] [--target <image|sound>] [--kind <kind>]');
  if (extra.length) usage('pixelriver bakeoff new takes one aspect (quote the --brief text)');
  const env = ctx.env ?? process.env;
  const r = newBakeoff({ projectRoot: requireProject(ctx), aspect, brief: ctx.flags.brief, criteria: ctx.flags.criteria, target: ctx.flags.target, kind: ctx.flags.kind, home: pixelriverHome(env), env, cwd: ctx.cwd });
  const t = r.data.target;
  const audio = (AUDIO_KINDS as readonly unknown[]).includes(r.data.kind) || /\.(wav|mp3|ogg)$/i.test(t?.path ?? '');
  const targetLine = t
    ? `target: ${t.from} (${t.by === 'flag' ? '--target' : `chosen from the wiki: ${t.why ?? 'its target frame'}`}; pass --target <${audio ? 'clip.wav|mp3|ogg' : 'image'}> to judge against another)`
    : audio
      ? 'target: none (an audio bake-off: target frames are images; pass --target <clip.wav|mp3|ogg> to set a sound to match)'
      : 'target: none (no fitting frame in pixelriver/wiki/art/targets/; pass --target <image> to set one)';
  const text = [`started the bake-off for ${aspect}: ${r.rel}`, `criteria: ${r.data.criteria.join('; ')}`, targetLine];
  if (r.kindFrom === 'aspect') text.push(`kind: ${r.data.kind} (an audio aspect by its name; pass --kind <kind> to set another)`);
  if (r.replaced) text.push(`(the open bake-off ${r.replaced} is no longer current)`);
  if (r.closedPick) text.push('closed the pick that was waiting for the user in the Home page (a new bake-off replaced its bake-off)');
  text.push(`next: make each candidate from the same brief, put it in the game, capture in-game screenshots, then pixelriver bakeoff add ${aspect} --label <name> --source <capability> --files <paths…> --evidence <screenshots…>; a recipe run of this brief (recipe run … --aspect ${aspect} --trial) is added with --run <run> in place of --source and --files`);
  // aspect first in the output (r.data's own aspect, the same value, keeps that place)
  return { data: { ...{ aspect }, bakeoff: r.rel, ...r.data, replaced: r.replaced, ...(r.closedPick ? { closedPick: true } : {}), ...(r.kindFrom ? { kindFrom: r.kindFrom } : {}) }, text: text.join('\n') };
}

async function add(ctx: BakeoffContext) {
  checkFlags(ctx.flags, { values: ['label', 'source', 'files', 'evidence', 'run'] }, 'add');
  const lists = listFlags(ctx.rawArgv);
  const { aspect, extra } = aspectArg(ctx, 'pixelriver bakeoff add <aspect> --label <name> (--run <run> | --source <capability-id|agent.*> --files <paths…>) [--evidence <screenshots…>]');
  if (extra.length !== lists.extra) usage('pixelriver bakeoff add takes one aspect; put the paths after --files and --evidence');
  if (ctx.flags.run !== undefined && (ctx.flags.source !== undefined || lists.files.length)) usage('--run takes the place of --source and --files: give one or the other');
  const env = ctx.env ?? process.env;
  const root = requireProject(ctx);
  const common = { projectRoot: root, aspect, label: ctx.flags.label, evidence: lists.evidence, cards: cardsFor(ctx, root), home: pixelriverHome(env), env, cwd: ctx.cwd };
  // a recipe run as the candidate (its module is loaded already: services/bakeoff.mts reads a pick's runs through it)
  const r = ctx.flags.run !== undefined
    ? (await import('../services/bakeoff-runs.mts')).addRunCandidate({ ...common, run: ctx.flags.run })
    : addCandidate({ ...common, source: ctx.flags.source, files: lists.files });
  const c = r.candidate;
  const flag = c.run ? 'a capability its run used is not cleared for commercial use, or its licence is not known' : 'not cleared for commercial use on the current plan';
  const text = `${r.replaced ? 'replaced' : 'added'} candidate ${c.label} (${c.source}): ${count(c.files.length, 'file')}, ${count(c.evidence.length, 'screenshot')}; ${count(r.count, 'candidate')} now${c.run ? `\nrun ${c.run.id}: ${count(c.run.results.length, 'result')}, nothing written into the run` : ''}\nlicense: ${plain(c.licenseNote, 300)}${c.commercialClear ? '' : `\nflag: ${flag} (kept in the bake-off; the user may upgrade)`}${r.closedPick ? `\nclosed the pick that was waiting for the user in the Home page (its candidates changed): pixelriver bakeoff review ${aspect} asks again` : ''}${r.warning ? `\nwarning: ${plain(r.warning, 400)}` : ''}`;
  return { data: { aspect, ...r }, text };
}

/**
 * `review <aspect>`. `rejudge`: judge again although a pick waits for the user (the new review replaces it). No flag
 * of this subcommand asks for it: `pixelriver bakeoff closeups --rejudge` does, for a tie judged once more with the
 * close-ups. `--timeout` is accepted and does nothing: a pick has no deadline.
 */
async function review(ctx: BakeoffContext, { rejudge = false }: { rejudge?: boolean } = {}) {
  checkFlags(ctx.flags, { values: ['reviewer', 'agent-judge', 'seed', 'timeout'], booleans: ['browser'] }, 'review');
  const { aspect, extra } = aspectArg(ctx, 'pixelriver bakeoff review <aspect> [--reviewer auto|agent|human|both] [--agent-judge model|session|<capability-id>] [--no-browser]');
  if (extra.length) usage('pixelriver bakeoff review takes one aspect');
  const reviewer = ctx.flags.reviewer ?? 'auto';
  if (!REVIEWERS.includes(reviewer)) usage('--reviewer takes auto, agent, human or both');
  const seed = ctx.flags.seed === undefined ? undefined : Number(ctx.flags.seed);
  if (seed !== undefined && (!Number.isSafeInteger(seed) || seed < 0)) usage('--seed takes a whole number');
  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  const home = pixelriverHome(env);
  const root = requireProject(ctx);
  const cards = cardsFor(ctx, root);
  // a review that would be refused (decided, too few candidates, one running) is refused before any close-up is
  // rendered or the services are probed; a pick that already waits in Home needs neither
  const waiting = checkReviewable({ projectRoot: root, aspect, reviewer, env }).waiting && !rejudge;
  const rows = waiting ? [] : deps.rows ?? (await servicesStatus({ cards, home, projectRoot: root, env, exclude: untrustedRoots(ctx.cwd), need: 'decision,vision,audio-understanding' })).rows;
  if (!waiting) {
    // a 3D bake-off is judged with in-scene close-ups beside the target crop (made again when a candidate changed; best effort)
    const near = await (await import('./bakeoff-closeups.mts')).ensureCloseups(ctx, aspect, { quiet: true });
    if (near.made) ctx.stderr.write(`bake-off ${aspect}: in-scene close-ups by ${near.made.method} put first in each candidate's evidence\n`);
    if (near.note) ctx.stderr.write(`bake-off ${aspect}: ${near.note} (judged without them; pixelriver bakeoff closeups ${aspect} says why)\n`);
  }
  const r = await reviewBakeoff({
    projectRoot: root, aspect, reviewer, agentJudge: ctx.flags['agent-judge'] ?? 'auto', cards, rows, home, env, seed, rejudge,
    backends: deps.backends ?? { os: osBackend({ env, home }), env: envBackend({ env }), command: commandBackend({ env }) },
    ...Object.fromEntries(['fetch', 'runSession', 'resolveHost', 'brokerHttp'].filter((k) => deps[k]).map((k) => [k, deps[k]])),
    log: (line: string) => ctx.stderr.write(`${line}\n`),
  });
  const who = `reviewer: ${r.reviewer.resolved} (${plain(r.reviewer.why, 200)})`;
  const rejudged = r.agent?.rejudge ? { settled: ', a third run settled a tie', tie: ' (a tie, also after a third run)', failed: ' (a tie; a third run could not be judged)' }[r.agent.rejudge.outcome] ?? '' : r.agent?.tie ? ' (a tie)' : '';
  const agent = r.agent?.pick ? `agent judge ${plain(r.agent.judge.id)}${r.agent.judge.host ? ` (${plain(r.agent.judge.host, 20)})` : ''}: ${r.agent.ranking.join(' > ')}${rejudged}` : r.agent ? `no agent judge could review (${failureText(r.agent.failures)})` : null;
  if (!r.pending) return { data: r, text: [who, agent, decisionText(aspect, r.decision)].filter(Boolean).join('\n') };
  // the user picks in the game's Home page: the link line to the pick's place there ends the agent's message
  const link = await (deps.ownerLink ?? ownerLink)(root, { to: r.place, home, env, browser: ctx.flags.browser !== false, deps });
  const n = currentBakeoff(root, aspect)?.data.candidates.length ?? 0;
  const linkLine = `**[Your turn: pick the ${aspect.replace(/-/g, ' ')}](${link.url})**`;
  const text = [
    r.again ? `pick still waiting: ${count(n, 'candidate')}, blind · review ${aspect} (nothing was judged again)` : `pick added: ${count(n, 'candidate')}, blind · review ${aspect}`,
    who, agent,
    'link line (the last line of your message, alone, bold):',
    linkLine,
    'next: pixelriver turn wait (in the background)',
  ].filter(Boolean).join('\n');
  return { data: { ...r, url: link.url, linkLine, tokened: link.tokened, browser: link.opened ? 'opened' : ctx.flags.browser === false ? 'skipped' : 'not-opened' }, text };
}

/**
 * `wait <aspect>`: block until the review is over, reading the bake-off's own state: a review that is judging is
 * followed until it decides, fails or begins to wait for the user; one that waits for the user's pick in the Home page
 * is followed until the pick is recorded there (or with `pixelriver bakeoff pick`), the user hands a tie back, or the
 * candidates change.
 */
async function wait(ctx: BakeoffContext) {
  checkFlags(ctx.flags, { values: ['timeout'] }, 'wait');
  const { aspect, extra } = aspectArg(ctx, 'pixelriver bakeoff wait <aspect> [--timeout 10m]');
  if (extra.length) usage('pixelriver bakeoff wait takes one aspect');
  const timeoutMs = ctx.flags.timeout === undefined ? WAIT_DEFAULT_MS : parseDuration(ctx.flags.timeout);
  const root = requireProject(ctx);
  const deadline = Date.now() + timeoutMs;
  /** The live bake-off and its latest review that was not replaced, as they are now. */
  const look = () => {
    const b = currentBakeoff(root, aspect);
    return { b, latest: b?.data.reviews.filter((r: { status?: unknown }) => r.status !== 'replaced').at(-1) ?? null };
  };
  let first = null; // the review this wait follows
  for (;;) {
    const { b, latest } = look();
    const status = b?.data.status ?? null;
    const decision = b?.data.decision ?? null;
    if (decision) {
      // the user's notes on pictures sent with the pick are kept in the review it decided
      const notes = notesOf(b?.data.reviews.find((r) => r.id === decision.review));
      const noted = notes.length ? { notes } : {};
      return { data: { aspect, state: 'done', decision, via: decision.via ?? null, status, ...noted }, text: `${decisionText(aspect, decision)}${notesText(notes, "the user's notes on the pictures (act on each for that file):")}`, exitCode: 0 };
    }
    if (latest?.status === 'tie') {
      const fix = `make two candidates closer to the look than the ones the judges split on (pixelriver bakeoff add ${aspect} …), then pixelriver bakeoff review ${aspect} again`;
      const notes = notesOf(latest);
      const noted = notes.length ? { notes } : {};
      return { data: { aspect, state: 'tie', decision: null, status, fix, ...noted }, text: `${aspect}: the user found it too close to call and handed it back; nothing was recorded and who made which stays hidden from them. Next: ${fix} (or, when the user names one in chat: pixelriver bakeoff pick ${aspect} <label>).${notesText(notes, "the user's notes on the pictures (what the next candidates should change):")}`, exitCode: 0 };
    }
    if (latest?.status === 'failed') {
      const why = failureText(latest.agent?.failures);
      return { data: { aspect, state: 'failed', decision: null, error: why || null, status }, text: `${aspect}: the review failed${why ? ` (${why})` : ''}; nothing was recorded.`, exitCode: 1 };
    }
    const judging = latest?.status === 'judging';
    const pending = latest?.status === 'pending';
    if (!judging && !pending) {
      // the review this wait followed is gone: a new candidate or a new bake-off closed the pick
      if (first) {
        // a pick sent from Home over a candidate's run that changed keeps the refusal's why and fix (closedPick)
        const closed = b?.data.closedPick;
        const why = typeof closed?.why === 'string' && closed.why ? closed.why : null;
        const fix = typeof closed?.fix === 'string' && closed.fix ? closed.fix : null;
        const text = why && fix
          ? `${aspect}: the pick was closed (${why}); nothing was recorded.\nnext: ${fix}`
          : `${aspect}: the pick was closed (the candidates changed, or a new bake-off was started); nothing was recorded. Run pixelriver bakeoff review ${aspect} again.`;
        return { data: { aspect, state: 'replaced', decision: null, status, why, fix }, text, exitCode: 1 };
      }
      throw new CliError(`no review of "${plain(aspect, 64)}" is waiting`, 1, { error: { code: 'bakeoff-no-review', fix: `pixelriver bakeoff review ${aspect}` } });
    }
    first ??= latest.id;
    // a review that still says judging once its runner let go of its lease is looked at once more: its runner writes
    // the review's last status before it lets go, so one that still says judging then really stopped
    // a latest review comes from b's own reviews (look), so b is set wherever latest is
    if (judging && !runnerLive(b!, latest)) {
      const again = look();
      if (again.latest?.id === latest.id && again.latest.status === 'judging' && !runnerLive(again.b!, again.latest)) {
        return { data: { aspect, state: 'stopped', decision: null, status: again.b!.data.status }, text: `${aspect}: the review stopped while judging (its process ended); nothing was recorded. Run pixelriver bakeoff review ${aspect} again.`, exitCode: 1 };
      }
      continue; // it moved on meanwhile: look again
    }
    if (Date.now() >= deadline) {
      const state = judging ? 'judging' : 'pending';
      return { data: { aspect, state, decision: null, status, ...(pending ? { review: latest.id } : {}) }, text: `${aspect}: ${judging ? 'the agent judge is still reviewing' : 'still waiting for the user to pick in the Home page (pixelriver bakeoff review ' + aspect + ' prints its link line again)'}. Run pixelriver bakeoff wait ${aspect} again.`, exitCode: 1 };
    }
    await sleep(Math.min(WAIT_POLL_MS, Math.max(1, deadline - Date.now())));
  }
}

function pick(ctx: BakeoffContext) {
  checkFlags(ctx.flags, { values: ['why', 'by'] }, 'pick');
  const [aspect, label, ...extra] = ctx.argv;
  if (!aspect || !label || extra.length) usage('usage: pixelriver bakeoff pick <aspect> <label> [--why "<reason>"] [--by human|agent] (a bake-off with a recipe run\'s candidate: --by human --why "<their words>", or --by agent --why "<reason>")');
  const env = ctx.env ?? process.env;
  // --by left out is the user's pick in a bake-off of hand candidates; where a candidate is a recipe run (the pick
  // approves or cancels it) the service asks for it said
  const r = pickBakeoff({ projectRoot: requireProject(ctx), aspect, label, why: ctx.flags.why, by: ctx.flags.by, home: pixelriverHome(env), env });
  return { data: r, text: decisionText(aspect, r.decision) };
}

function show(ctx: BakeoffContext) {
  checkFlags(ctx.flags, {}, 'show');
  const { aspect, extra } = aspectArg(ctx, 'pixelriver bakeoff show <aspect> [--json]');
  if (extra.length) usage('pixelriver bakeoff show takes one aspect');
  const env = ctx.env ?? process.env;
  const s = showBakeoff({ projectRoot: requireProject(ctx), aspect });
  return { data: s, text: renderShow(s) };
}

/** The sha-256 of a file, or null when it cannot be read. */
function fileHash(file: string) {
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}
/** The sha-256 of a candidate file's copy in the bake-off folder (`files[].path`), or null when there is none. */
const storedHash = (dir: string, f: CandidateFile | null | undefined) => (typeof f?.path === 'string' && /^candidates\//.test(f.path) && !f.path.split('/').includes('..') ? fileHash(path.join(dir, ...f.path.split('/'))) : null);

/**
 * `pixelriver bakeoff retire <aspect>`: after the pick, the losing candidates' files that sit in the game (public/,
 * src/assets/) move out with their provenance records into the git-ignored .pixelriver/retired/ (nothing is deleted), so
 * they no longer ship or need an asset page. The winner's files stay, and so does any file at a loser's path that is no
 * longer byte for byte the loser's copy in the bake-off (listed as kept, with why).
 */
async function retire(ctx: BakeoffContext) {
  checkFlags(ctx.flags, {}, 'retire');
  const { aspect, extra } = aspectArg(ctx, 'pixelriver bakeoff retire <aspect>');
  if (extra.length) usage('pixelriver bakeoff retire takes one aspect');
  const root = requireProject(ctx);
  const b = currentBakeoff(root, aspect);
  if (!b) throw new CliError(`no bake-off for "${plain(aspect, 64)}"`, 1, { error: { code: 'bakeoff-not-found', fix: 'pixelriver bakeoff show <aspect> names the aspects with a bake-off' } });
  const d = b.data.decision;
  if (!d?.label) throw new CliError(`the bake-off for "${plain(aspect, 64)}" is not decided yet: retire its losers after the pick`, 1, { error: { code: 'bakeoff-undecided', fix: `pixelriver bakeoff review ${aspect}, or pixelriver bakeoff pick ${aspect} <label>` } });
  const hasFrom = (f: CandidateFile): f is { from: string; path?: unknown } => typeof f?.from === 'string' && f.from !== '' && !f.from.split('/').includes('..');
  const filesOf = (c: Candidate | null | undefined) => (Array.isArray(c?.files) ? c.files : []).filter(hasFrom);
  const winner = b.data.candidates.find((c: Candidate) => c.label === d.label);
  const keep = new Set(filesOf(winner).map((f) => f.from));
  const winnerHashes = new Set(filesOf(winner).map((f) => storedHash(b.dir, f)).filter(Boolean));
  // a path is retired only while it still holds that loser's file (its copy in the bake-off, byte for byte): the winner
  // may have been installed over a loser's path since, and a file that is not the loser's never leaves the game
  // (several losers may have been added from one path: the file there is a loser's when it matches any of their copies)
  const byPath = new Map<string, Array<{ from: string; path?: unknown }>>();
  for (const f of b.data.candidates.filter((c: Candidate) => c.label !== d.label).flatMap(filesOf)) {
    if (keep.has(f.from) || !/^(?:public|src\/assets)\//i.test(f.from)) continue;
    byPath.set(f.from, [...(byPath.get(f.from) ?? []), f]);
  }
  const losers: string[] = [];
  const skipped: Array<{ from: string; why: string }> = [];
  for (const [from, files] of byPath) {
    const abs = path.join(root, ...from.split('/'));
    if (!existsSync(abs)) continue;
    const stored = files.map((f) => storedHash(b.dir, f)).filter(Boolean);
    const now = stored.length ? fileHash(abs) : null;
    if (!stored.length) skipped.push({ from, why: 'the bake-off holds no copy of the candidate file to compare it with' });
    else if (!stored.includes(now)) skipped.push({ from, why: 'it no longer holds a losing candidate\'s file (it was changed or replaced since)' });
    else if (winnerHashes.has(now)) skipped.push({ from, why: 'it holds the same bytes as the winner\'s file' });
    else losers.push(from);
  }
  const skippedText = skipped.length ? `\nkept in the game (not the losing candidate's file now): ${skipped.map((s) => `${plain(s.from, 120)} (${s.why})`).join('; ')}` : '';
  if (!losers.length) return { data: { aspect, retired: [], skipped }, text: `${aspect}: no losing candidate's file is in the game (public/ or src/assets/): nothing to retire${skippedText}` };
  const r = (ctx.deps?.retireAssets ?? retireAssets)(root, losers.map((f) => path.join(root, ...f.split('/'))));
  const { refreshAssetBlocks } = await import('../wiki-records.mts');
  const pages = await refreshAssetBlocks(root);
  return {
    data: { aspect, ...r, skipped, pages },
    text: `${aspect}: retired ${count(r.files.length, 'losing candidate file')} into ${r.dir}/ (git-ignored, records kept next to them):\n${r.files.map((f: { from: string }) => `  ${f.from}`).join('\n')}${skippedText}${pages.length ? `\nasset page${pages.length === 1 ? '' : 's'} updated from the records: ${pages.join(', ')}` : ''}${(r.warnings ?? []).map((w: unknown) => `\nwarning: ${plain(w, 400)}`).join('')}`,
  };
}

/**
 * `pixelriver bakeoff drop <aspect> --why "<why it was given up>"`: a bake-off started and given up (the aspect was made
 * another way, or it never got candidates) closes with no pick, so it no longer counts as open (pixelriver wiki unfiled,
 * lint's bakeoff-open). Its files stay; a new candidate or review reopens it.
 */
function drop(ctx: BakeoffContext) {
  checkFlags(ctx.flags, { values: ['why'] }, 'drop');
  const { aspect, extra } = aspectArg(ctx, 'pixelriver bakeoff drop <aspect> --why "<why it was given up>"');
  if (extra.length) usage('pixelriver bakeoff drop takes one aspect (and --why "<why it was given up>")');
  if (typeof ctx.flags.why !== 'string') usage(`say why it was given up: pixelriver bakeoff drop ${plain(aspect, 64)} --why "<why>"`);
  const env = ctx.env ?? process.env;
  const r = dropBakeoff({ projectRoot: requireProject(ctx), aspect, why: ctx.flags.why, home: pixelriverHome(env), env });
  const n = r.dropped.candidates.length;
  return { data: r, text: `${aspect}: bake-off dropped with no pick (${plain(r.dropped.why, 160)}); ${n ? `its ${n} candidate${n === 1 ? ' stays' : 's stay'} in ${r.bakeoff}` : 'it had no candidates'}. A new candidate or review reopens it.` };
}

/** The review subcommand's result, and the review that `closeups --rejudge` runs (./bakeoff-closeups.mts). */
export type ReviewResult = Awaited<ReturnType<typeof review>>;
export type JudgeAgain = typeof judgeAgain;

// in-scene close-ups of 3D candidates (./bakeoff-closeups.mts); the review it runs for --rejudge judges again over a
// waiting pick
const judgeAgain = (ctx: BakeoffContext): Promise<ReviewResult & { exitCode?: undefined }> => review(ctx, { rejudge: true });
const closeups = async (ctx: BakeoffContext) => (await import('./bakeoff-closeups.mts')).closeups(ctx, { review: judgeAgain });
const SUBCOMMANDS = { new: newCommand, add, review, wait, pick, show, retire, drop, closeups };

/** @param ctx */
export async function run(ctx: BakeoffContext): Promise<CommandResult & { text: string }> {
  const [sub, ...rest] = ctx.argv;
  const fn = sub !== undefined && Object.hasOwn(SUBCOMMANDS, sub) ? SUBCOMMANDS[sub as keyof typeof SUBCOMMANDS] : null;
  if (!fn) usage(`Unknown or missing bakeoff subcommand "${plain(sub ?? '', 40)}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}
