// Lint rules on the time budget's records (a lint module: wiki.mts loads `lintRules`): a last critic round run before
// its window (critic-round-early), a done audit with more agents than the `auditors` cap (audit-agents-over-cap), a
// quality window moved earlier with no user approval recorded (budget-window-moved) and fewer budget hours than
// design/scope.md records with none (budget-hours-lowered). All warnings. The stage set before the quality floor
// (finish-before-floor) stays in wiki.mts's budget checks.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LAST_ROUND_AT, QUALITY_FLOOR_AT, approvalsOf, approvedWindowStart, budgetOf, deriveCaps, fmtClock, fmtHours, lastRoundStart } from './budget.mts';
import { readAgentRuns } from './agent-ledger.mts';
import type { AgentRun } from './agent-ledger.mts';
import { isIsoDateTime } from './dates.mts';
import { findProjectRoot, readProject } from './project.mts';
import { budgetFactsAt, sectionOf, wikiRootFor } from './wiki.mts';

/** Where `pixelriver critic packet --round <n>` writes. */
const CRITIC_DIR = path.join('.pixelriver', 'critic');

export type Finding = { path: string, line?: number, rule: string, message: string, severity: 'error'|'warning'|'note' };

export function lintRules(ctx: {
    root?: string; wikiDir?: string; project?: Record<string, any> | null; now?: Date;
    readPage?: (rel: string) => ({ text: string; frontmatter?: any; bodyLine?: number } | null);
  }): Finding[] {
  const projectRoot = projectRootOf(ctx);
  if (!projectRoot) return [];
  let project = ctx.project ?? null;
  if (!project) {
    try {
      project = readProject(projectRoot);
    } catch {
      return [];
    }
  }
  const wikiRoot = ctx.wikiDir ?? wikiRootFor(projectRoot, project);
  const out = [];
  const early = lastRoundEarly(projectRoot, project);
  if (early) out.push(early);
  const audit = auditOverCap(projectRoot, project, { wikiRoot, readPage: ctx.readPage });
  if (audit) out.push(audit);
  out.push(...windowMoved(project));
  const hours = hoursLowered(projectRoot, project, { wikiRoot, readPage: ctx.readPage });
  if (hours) out.push(hours);
  return out;
}

type LintContext = Parameters<typeof lintRules>[0];
type Project = NonNullable<LintContext['project']>;
type PageOpts = { wikiRoot?: string | null; readPage?: LintContext['readPage'] | null };

/** A wiki page's text: through the lint context's reader when there is one, else from disk ('' when unreadable). */
function pageText(projectRoot: string, project: Project, rel: string, { wikiRoot = null, readPage = null }: PageOpts = {}) {
  try {
    const page = readPage ? readPage(rel) : null;
    return page?.text ?? readFileSync(path.join(wikiRoot ?? wikiRootFor(projectRoot, project), ...rel.split('/')), 'utf8');
  } catch {
    return '';
  }
}

/** The project folder of a lint context (`root`, else the folder above `wikiDir`), or null. */
function projectRootOf(ctx: LintContext) {
  for (const dir of [ctx.root, ctx.wikiDir]) {
    if (!dir) continue;
    const root = findProjectRoot(dir);
    if (existsSync(path.join(root, 'pixelriver', 'project.json'))) return root;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// critic-round-early: the round cap's round ran before lastRoundAt's derived default

/** `at` of `.pixelriver/critic/r<n>/packet.json` (when the round's packet was made), or null. */
export function packetTime(projectRoot: string, n: number) {
  try {
    const p = JSON.parse(readFileSync(path.join(projectRoot, CRITIC_DIR, `r${n}`, 'packet.json'), 'utf8'));
    return typeof p?.at === 'string' && Number.isFinite(Date.parse(p.at)) ? p.at : null;
  } catch {
    return null;
  }
}

/**
 * Budget minutes at a wall-clock time: minutes since budget.startedAt less the recorded pauses (budget.pauses with an
 * `at`) up to then. A pause with no time is not taken off, so a round never reads earlier than it ran.
 */
export function budgetMinutesAt(budget: { startedAt?: string | null; pauses?: unknown } | null | undefined, at: string | null | undefined) {
  const start = Date.parse(budget?.startedAt ?? '');
  const t = Date.parse(at ?? '');
  if (!Number.isFinite(start) || !Number.isFinite(t)) return null;
  const paused = (Array.isArray(budget!.pauses) ? budget!.pauses : [])
    .filter((p) => p && typeof p.minutes === 'number' && isIsoDateTime(p.at) && Date.parse(p.at) <= t)
    .reduce((n, p) => n + p.minutes, 0);
  return Math.max(0, Math.floor((t - start) / 60000 - paused));
}

/**
 * The last allowed critic round (the round cap) made its packet before its window opened: the derived window (from
 * lastRoundAt, 60% of the budget), or the earlier one the user approved (budget.approvals, budget.mts
 * approvedWindowStart). The changes after it go unrated. Never for a single-round cap (round 1 is not held to it).
 */
export function lastRoundEarly(projectRoot: string, project: Project): Finding | null {
  const b = budgetOf(project);
  if (!b || !b.startedAt) return null;
  const caps = deriveCaps(b);
  if (caps.criticMaxRounds < 2) return null;
  let facts;
  try {
    facts = budgetFactsAt(projectRoot, project);
  } catch {
    return null;
  }
  if (!facts?.criticLast?.n || (facts.criticRounds ?? 0) < caps.criticMaxRounds) return null;
  const allowed = approvedWindowStart(project);
  if (!allowed) return null; // the user approved any time (lastRoundAt 0)
  const n = caps.criticMaxRounds; // the cap's round, not a scoped extra round after it
  const at = packetTime(projectRoot, n);
  const ranAt = at ? budgetMinutesAt(project.budget, at) : null;
  if (ranAt === null || ranAt >= allowed.at) return null;
  const window = allowed.approved ? `the window the user approved opens (${fmtClock(allowed.at)}, budget.approvals)` : `its window opens (${fmtClock(allowed.at)}, lastRoundAt's derived default)`;
  return {
    path: 'polish/juice.md',
    rule: 'critic-round-early',
    severity: 'warning',
    message: `the last critic round (${n}, the round cap) ran at ${fmtClock(ranAt)} budget time, ${allowed.at - ranAt} min before ${window}, so the changes after it are unrated: run the one scoped extra round when pixelriver budget says it fits, else name them as unrated in the final note; only the user moves the last round earlier (pixelriver-build references/budget-mode.md)`,
  };
}

// ---------------------------------------------------------------------------------------------
// audit-agents-over-cap: the done audit ran more agents than `auditors`

const NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 });
const AUDITORS_RE = /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:fresh\s+|parallel\s+|independent\s+|separate\s+)*(?:auditors?|audit(?:ing)?\s+(?:sub)?agents?)\b/gi;
const AGENT_AUDIT_RE = /\b(\d{1,2})[- ]agent\s+(?:done[- ])?audit\b/gi;

/** The most auditors the Done audit section says ran ("five fresh auditors", "a 6-agent audit"), or 0. */
export function auditorsInText(text: unknown) {
  let most = 0;
  for (const re of [AUDITORS_RE, AGENT_AUDIT_RE]) {
    for (const m of String(text ?? '').matchAll(re)) {
      const word = m[1].toLowerCase();
      const n = NUMBER_WORDS[word] ?? Number(word);
      if (Number.isFinite(n)) most = Math.max(most, n);
    }
  }
  return most;
}

/**
 * The most ledger runs of an auditor role that ran at the same time (each from startedAt to doneAt, else to its
 * relaunch, else to its box end).
 */
export function auditorsAtOnce(agents: ReadonlyArray<Pick<AgentRun, 'role' | 'startedAt' | 'box' | 'doneAt' | 'supersededAt'>>, { boxMinutes = 15 }: { boxMinutes?: number } = {}) {
  const spans = agents
    .filter((a) => /audit/i.test(String(a.role ?? '')) && isIsoDateTime(a.startedAt))
    .map((a) => {
      const from = Date.parse(a.startedAt!); // the filter above kept only an ISO startedAt
      const box = typeof a.box === 'number' && a.box > 0 ? a.box : boxMinutes;
      const end = [a.doneAt, a.supersededAt].find((t) => isIsoDateTime(t));
      const to = end ? Date.parse(end) : from + box * 60000;
      return [from, Math.max(from, to)];
    });
  // at each start, the runs going on then: itself, and every other that started by then and had not ended (a run that
  // ends as another starts, a relaunch, is not at once with it)
  let most = 0;
  spans.forEach(([from], i) => {
    most = Math.max(most, spans.filter(([a, b], j) => j === i || (a <= from && from < b)).length);
  });
  return most;
}

/**
 * How many auditors the done audit ran at most, from the agent ledger and the Done audit section of
 * tech/verification.md, against the `auditors` cap. Null when within it or unknown.
 */
export function auditorOverrun(projectRoot: string, project: Project, { wikiRoot = null, readPage = null }: PageOpts = {}): { count: number; cap: number; source: string } | null {
  const caps = deriveCaps(budgetOf(project));
  const ledger = auditorsAtOnce(readAgentRuns(projectRoot), { boxMinutes: caps.agentMinutes });
  let text = '';
  try {
    const page = readPage ? readPage('tech/verification.md') : null;
    text = page?.text ?? readFileSync(path.join(wikiRoot ?? wikiRootFor(projectRoot, project), 'tech', 'verification.md'), 'utf8');
  } catch {
    text = '';
  }
  const section = sectionOf(text, /^done audit\b/i);
  const written = section ? auditorsInText(section.lines.join('\n')) : 0;
  const count = Math.max(ledger, written);
  if (count <= caps.auditors) return null;
  return { count, cap: caps.auditors, source: ledger >= written ? '.pixelriver/agents.jsonl' : 'tech/verification.md "## Done audit"' };
}

/** @returns */
function auditOverCap(projectRoot: string, project: Project, opts: PageOpts): Finding | null {
  const o = auditorOverrun(projectRoot, project, opts);
  if (!o) return null;
  return {
    path: 'tech/verification.md',
    rule: 'audit-agents-over-cap',
    severity: 'warning',
    message: `the done audit ran ${o.count} auditors at once (${o.source}), and the cap is ${o.cap} (auditors in pixelriver budget): one fresh auditor in its box, behaviour checks first (pixelriver-build references/done-audit.md); a larger audit needs budget.caps.auditors raised with a logged reason first`,
  };
}

// ---------------------------------------------------------------------------------------------
// budget-window-moved: floorAt or caps.lastRoundAt below its default, or caps.criticRoundMinLeft raised until the last
// round's window opens sooner, with no user approval recorded

/** @returns */
export function windowMoved(project: Project): Finding[] {
  const b = budgetOf(project);
  if (!b) return [];
  const total = Math.round(b.hours * 60);
  const out: Finding[] = [];
  const warn = (key: string, value: unknown, what: string) => out.push({
    path: 'plan.md',
    rule: 'budget-window-moved',
    severity: 'warning',
    message: `pixelriver/project.json budget.${key} is ${value}${what}, with no user approval recorded: only the user moves the quality window earlier; set it back (pixelriver project set budget.${key}=null), or, if the user asked for it, record their words (pixelriver project set budget.${key}=${value} --user-approved "<the user's words>")`,
  });
  // `what`: the default it moved before (lastRoundAt's is 60% of the budget, which `pixelriver budget` does not list as its
  // value under 2 hours: one critic round has no window, so it lists 0)
  const check = (key: string, value: unknown, def: number, what = 'its derived default') => {
    if (typeof value !== 'number' || value >= def) return;
    if (approvalsOf(project).some((a) => a.key === key && typeof a.value === 'number' && a.value <= value)) return;
    warn(key, value, ` (${fmtClock(value)} budget time), before ${what} (${fmtClock(def)})`);
  };
  check('floorAt', b.floorAt, Math.round(total * QUALITY_FLOOR_AT));
  const caps = deriveCaps(b);
  const last = b.caps?.lastRoundAt;
  if (typeof last === 'number' && last < total) check('caps.lastRoundAt', last, Math.round(total * LAST_ROUND_AT), '60% of the budget');
  // a round that needs more time left must start sooner: past its default, criticRoundMinLeft opens the window earlier
  const minLeft = b.caps?.criticRoundMinLeft;
  if (caps.overridden.includes('criticRoundMinLeft')) {
    const from = lastRoundStart(caps, { total });
    const without = lastRoundStart({ ...caps, criticRoundMinLeft: deriveCaps({ ...b, caps: {} }).criticRoundMinLeft }, { total });
    const allowed = approvedWindowStart(project);
    if (from !== null && without !== null && from < without && allowed && from < allowed.at) {
      warn('caps.criticRoundMinLeft', minLeft, `: a round that needs ${minLeft} min left must start by ${fmtClock(from)} budget time, which opens the last critic round's window before its derived start (${fmtClock(without)})`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// budget-hours-lowered: fewer budget hours than design/scope.md records, with no user approval recorded

/**
 * The budget hours design/scope.md records ("Budget: 4 h of building …", "Budget: 90 min …"), or null (none, "No time
 * budget", or only the template's TODO line).
 */
export function scopeHours(text: unknown) {
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (/TODO\(pixelriver\)/.test(line)) continue;
    const m = /\bbudget\s*:\s*(\d+(?:\.\d+)?)\s*(h|hours?|min(?:ute)?s?)\b/i.exec(line);
    if (m) return /^min/i.test(m[2]) ? Number(m[1]) / 60 : Number(m[1]);
  }
  return null;
}

/**
 * budget.hours below what design/scope.md records, and no budget.approvals entry for fewer hours (pixelriver project set
 * budget.hours=<h> --user-approved "…" writes one): the budget was cut by hand, or scope.md is stale.
 */
export function hoursLowered(projectRoot: string, project: Project, opts: PageOpts = {}): Finding | null {
  const b = budgetOf(project);
  if (!b) return null;
  const recorded = scopeHours(pageText(projectRoot, project, 'design/scope.md', opts));
  if (recorded === null || b.hours >= recorded) return null;
  if (approvalsOf(project).some((a) => a.key === 'hours' && typeof a.value === 'number' && a.value <= b.hours)) return null;
  return {
    path: 'design/scope.md',
    rule: 'budget-hours-lowered',
    severity: 'warning',
    message: `pixelriver/project.json budget.hours is ${b.hours}, below the ${fmtHours(recorded)} design/scope.md records, with no user approval recorded: only the user cuts the budget; set it back (pixelriver project set budget.hours=${recorded}), or, if the user cut it before the clock ran, update design/scope.md's Budget line`,
  };
}
