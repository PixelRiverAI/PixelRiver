// Lint rules on the time budget's records (a lint module: wiki.mts loads `lintRules`): a done audit with more agents
// than the `auditors` cap (audit-agents-over-cap) and fewer budget hours than design/scope.md records with no user
// approval (budget-hours-lowered). Both warnings.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { approvalsOf, budgetOf, capsOf, fmtHours } from './budget.mts';
import { readAgentRuns } from './agent-ledger.mts';
import type { AgentRun } from './agent-ledger.mts';
import { isIsoDateTime } from './dates.mts';
import { findProjectRoot, readProject } from './project.mts';
import { sectionOf, wikiRootFor } from './wiki.mts';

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
  const audit = auditOverCap(projectRoot, project, { wikiRoot, readPage: ctx.readPage });
  if (audit) out.push(audit);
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
  const caps = capsOf(project);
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
