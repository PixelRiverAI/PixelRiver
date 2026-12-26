// Build progress, computed once for everything that shows it: `pixelriver status` (--line, --tasklist, --json), `pixelriver wiki
// tick`, `pixelriver milestone close`, the hooks and lint. It reads the plan's milestones (the current one is the first with
// open tasks), the budget clock, the last critic round, open review findings, background helpers,
// the orchestration each check ran with, the recorded orchestration consent and the hooks' heartbeat; on request also
// the wiki's health and the host profile. Everything here only reads (the wiki health fills .pixelriver/cache).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { errorMessage, isInt } from './guards.mts';
import { count } from './output.mts';
import { readProject } from './project.mts';
import { beforeBuild, interviewCommand, lookSettled, pressOf, startStatus } from './game-start.mts';
import type { SentLook } from './game-start.mts';
import type { startRound } from './interview.mts';
import { gameHash } from './game-hash.mts';
import type { BundlePage } from './wiki.mts';
import { grantedView } from './machine-record.mts';
import { readGameStyle } from './game-style.mts';
import { gpuRecords, meantCommand, pendingPictures, pictureText } from './scenario-runs.mts';
import { checkTargets, readTargets } from './game-targets.mts';
import { lookSummary } from './scene-record.mts';
import { budgetReport, fmtClock } from './budget.mts';
import {
  CRITIC_DIMENSIONS, HEADING_RE, OPEN_OK_RE, briefCapsAt, budgetFacts, bulkOpenCover, checklistItems, criticBarOf, criticLog, criticRoundScope, fenceBlanked, roundScores,
  lateMilestones, planCurrentFirst, planSaysDone, readWikiPage, saysNotDone, wikiRootFor,
} from './wiki.mts';
import { agentStates } from './agent-ledger.mts';
import { trackReadiness } from './tracks.mts';
import { reviewOrchestration, reviewStatus } from './review.mts';
import { SCRATCH, evidenceIndex, refsIn, resolveRef } from './evidence.mts';
import { hooksStatus } from './hooks/index.mts';
import { answeredAt, detectHost, effortLine, workflowsOption } from './host.mts';
import { wikiHealth } from './wiki-owners.mts';
import { handsOffReason, ownerLane, readVerdicts } from './verdicts.mts';
import { looksLane } from './look-lane.mts';
import { reportsFor, withOwnerReports } from './owner-reports.mts';
import { memoText } from './file-memo.mts';

/** The 13 critic dimensions by their display names (pixelriver-build references/critic-round.md). */
export const DIMENSION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  coreLoop: 'Core loop',
  controlsFeel: 'Controls & feel',
  challengePacing: 'Challenge & pacing',
  contentVariety: 'Content & variety',
  progressionGoals: 'Progression & goals',
  completeness: 'Completeness',
  graphicsArt: 'Graphics & art',
  effectsJuice: 'Effects & juice',
  audio: 'Audio',
  uiUx: 'UI & UX',
  stabilityPerf: 'Stability & performance',
  mobileReadiness: 'Mobile readiness',
  briefFidelity: 'Brief fidelity',
});
export const dimLabel = (dim: string) => DIMENSION_LABELS[dim] ?? dim;

/** The most items a host task list takes (the desktop plan list holds 1-12 steps). */
export const TASKLIST_MAX = 12;
/** The id of the fixed last milestone (plan.md `## Finishing`). */
export const FINISHING_ID = 'Finishing';
/** Its heading: "Finishing", "Finishing (by 3:30)", "Finishing:". */
const FINISHING_HEAD_RE = /^finishing\s*(?:\([^)]*\))?\s*:?\s*$/i;

/**
 * Where a task's own tail starts: " — accept: …", " — evidence: …", " — left open: …", " — n/a: …"; without the dash
 * only after a clause end ("…shows. Evidence: …"; a comma ends no clause) or as a bold label (" **evidence**: …",
 * " **Accept:** …"), as wiki-records.mts pageItems reads it: "Capture evidence: the title and HUD" keeps its words.
 */
const TAIL_RE = /\s+[—–-]{1,2}\s*(?:\*\*|__)?(?:accept|evidence|left open|n\/a)(?:\*\*|__)?\s*:|(?<=[.;)!?])\s+(?:\*\*|__)?(?:accept|evidence|left open)(?:\*\*|__)?\s*:|\s(?:\*\*|__)(?:accept|evidence|left open)(?::(?:\*\*|__)|(?:\*\*|__)\s*:)/i;

/** A plan task without its accept, evidence or left-open tail. */
export function claimOf(text: unknown) {
  const t = String(text ?? '').trim();
  const m = TAIL_RE.exec(t);
  return (m ? t.slice(0, m.index) : t).trim();
}

/** `s` on one line, at most `max` characters, cut at a word end with "…". */
export function clip(s: unknown, max: number) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const room = t.slice(0, max - 1);
  const cut = room.lastIndexOf(' ');
  return `${(cut > max / 2 ? room.slice(0, cut) : room).replace(/[\s,;:.—–-]+$/, '')}…`;
}

export type OutlineItem = { line: number; text: string; claim: string; ticked: boolean; closed: boolean; milestone: string | null };
type MilestoneGroup = { n: number; id: string; title: string; line: number; by: number | null; finishing: boolean; items: OutlineItem[] };
type FinishingGroup = { id: string; title: string; line: number; items: OutlineItem[] };
type GroupCounts = { done: number; total: number; open: number };
type Outline = {
  milestones: Array<MilestoneGroup & GroupCounts>; finishing: (FinishingGroup & GroupCounts) | null; items: OutlineItem[]; done: number; total: number;
  current: { id: string; title: string; open: number; done: number; total: number; line: number } | null; next: string | null;
};

/**
 * plan.md as milestones: each `M<n>` heading with its tasks (checklistItems: fences, TODO markers and stretch lists
 * skipped), and the fixed Finishing section (a non-milestone heading "Finishing"). A task is closed when ticked, marked
 * "n/a:" / "left open:" or under a bulk left-open line naming the budget (as milestoneProgress counts it). Milestones
 * with no task are left out. `current`: the lowest-numbered milestone with an open task, else Finishing when it has one.
 */
export function planOutline(page: { text: string; error?: unknown } | null) {
  const out: Outline = { milestones: [], finishing: null, items: [], done: 0, total: 0, current: null, next: null };
  if (!page || page.error || typeof page.text !== 'string') return out;
  const heads: Array<{ line: number; level: number; text: string }> = [];
  fenceBlanked(page.text).forEach((l, i) => {
    const h = HEADING_RE.exec(l);
    if (h) heads.push({ line: i + 1, level: h[1].length, text: h[2].replace(/[*_`]/g, '').trim() });
  });
  const byNumber = new Map<number, MilestoneGroup>();
  for (const h of heads) {
    const m = /^m(\d{1,2})\b\s*[:.)—–-]*\s*(.*)$/i.exec(h.text);
    if (!m || byNumber.has(Number(m[1]))) continue;
    const by = /\(\s*by\s+(\d{1,2}):([0-5]\d)\s*\)/i.exec(m[2]);
    const title = m[2].replace(/\(\s*by\s+\d{1,2}:[0-5]\d\s*\)/i, '').replace(/\s+/g, ' ').trim();
    byNumber.set(Number(m[1]), { n: Number(m[1]), id: `M${m[1]}`, title, line: h.line, by: by ? Number(by[1]) * 60 + Number(by[2]) : null, finishing: FINISHING_HEAD_RE.test(title), items: [] });
  }
  // the fixed section is a heading that is just "Finishing" (a "(by 3:30)" schedule allowed), the shallowest one, the
  // last of those: a "#### Finishing touches" inside a milestone stays that milestone's
  const fins = heads.filter((h) => h.level >= 2 && FINISHING_HEAD_RE.test(h.text));
  const top = Math.min(...fins.map((h) => h.level));
  const fh = fins.filter((h) => h.level === top).at(-1);
  const finEnd = fh ? (heads.find((h) => h.line > fh.line && h.level <= fh.level)?.line ?? Infinity) : null;
  const finishing: FinishingGroup | null = fh ? { id: FINISHING_ID, title: FINISHING_ID, line: fh.line, items: [] } : null;
  const covered = bulkOpenCover(page, { budgetSet: true });
  for (const it of checklistItems(page, null)) {
    const item = { line: it.line, text: it.text, claim: claimOf(it.text), ticked: it.ticked, closed: it.ticked || OPEN_OK_RE.test(it.text) || covered(it.line), milestone: it.milestone === null ? null : `M${it.milestone}` };
    out.items.push(item);
    if (finishing && it.line > fh!.line && it.line < finEnd!) {
      item.milestone = FINISHING_ID;
      finishing.items.push(item);
    } else if (it.milestone !== null && byNumber.has(it.milestone)) {
      byNumber.get(it.milestone)!.items.push(item);
    }
  }
  out.milestones = [...byNumber.values()].map(countGroup).filter((m) => m.total > 0).sort((a, b) => a.n - b.n);
  out.finishing = finishing ? countGroup(finishing) : null;
  return tallyOutline(out);
}

/** A milestone group with its done, total and open counts. */
const countGroup = <G extends { items: OutlineItem[] }>(g: G) => Object.assign(g, { done: g.items.filter((x) => x.closed).length, total: g.items.length, open: g.items.filter((x) => !x.closed).length });

/** An outline's totals and its current milestone (the first with an open task, else Finishing) with the next task. */
function tallyOutline(out: Outline) {
  out.done = out.items.filter((x) => x.closed).length;
  out.total = out.items.length;
  out.current = null;
  out.next = null;
  // no milestone yet (the plan is still the template): nothing is current, not even Finishing
  const cur = out.milestones.find((m) => m.open > 0) ?? (out.milestones.length && out.finishing?.open ? out.finishing : null);
  if (cur) {
    const first = cur.items.find((x) => !x.closed);
    out.current = { id: cur.id, title: cur.title, open: cur.open, done: cur.done, total: cur.total, line: cur.line };
    out.next = first ? first.claim : null;
  }
  return out;
}

/**
 * The .pixelriver/ folders that reading commands, the hooks and the locks create in any clone (the owner-index and wiki-health
 * cache, the hook heartbeat, lock files): none holds evidence, so a fresh clone with only these is still unchecked.
 */
const SELF_WRITTEN = new Set(['cache', 'hooks', 'locks']);

/**
 * Can evidence be checked here: does .pixelriver/ hold a folder other than SELF_WRITTEN (scenario runs, captures, playtest
 * output, records)? A fresh clone has no .pixelriver/, and `pixelriver status` or a session start there writes only the cache and
 * the heartbeat, so its answer stays the same from one call to the next.
 */
export function evidenceCheckable(root: string) {
  try {
    return readdirSync(path.join(root, SCRATCH), { withFileTypes: true }).some((d) => d.isDirectory() && !SELF_WRITTEN.has(d.name));
  } catch {
    return false;
  }
}

/**
 * The ticked plan tasks whose `scenario:` / `capture:` evidence does not resolve (evidence.mts resolveRef: no passing
 * run, a missing screenshot, a capture from a run that logged errors): `[{ line, milestone, claim, ref, reason }]`, the
 * first failing reference of each. Empty when no tick cites one, or when nothing here can be checked yet
 * (evidenceCheckable: a fresh clone). It lists every capture under .pixelriver/ (about 0.2 s on a game with 2,000 of them),
 * which is why computeProgress runs it only when `unverified` or `tasklist` is read.
 */
export function evidenceGaps(root: string, outline: ReturnType<typeof planOutline>) {
  const ticked = outline.items.filter((it) => it.ticked && /(?:scenario|capture):/.test(it.text));
  if (!ticked.length || !evidenceCheckable(root)) return [];
  const index = evidenceIndex(root);
  const seen = new Map();
  const resolve = (ref: ReturnType<typeof refsIn>[number]) => {
    if (!seen.has(ref.raw)) {
      try {
        seen.set(ref.raw, resolveRef(index, ref));
      } catch (err) {
        seen.set(ref.raw, { ok: false, reason: `it could not be checked (${String(errorMessage(err) ?? err).slice(0, 80)})` });
      }
    }
    return seen.get(ref.raw);
  };
  const gaps = [];
  for (const it of ticked) {
    for (const ref of refsIn(it.text)) {
      const r = resolve(ref);
      if (r.ok) continue;
      gaps.push({ line: it.line, milestone: it.milestone, claim: it.claim, ref: ref.raw, reason: r.reason });
      break;
    }
  }
  return gaps;
}

/**
 * The outline the host task list mirrors: a tick counts as done only when its evidence resolves, so a task in `gaps`
 * is open there (and its milestone with it), whatever plan.md's checkbox says.
 */
export function withEvidence(outline: ReturnType<typeof planOutline>, gaps: Array<{ line: number }>) {
  if (!gaps.length) return outline;
  const bad = new Set(gaps.map((g) => g.line));
  const items = outline.items.map((it) => (bad.has(it.line) ? { ...it, closed: false } : it));
  const byLine = new Map(items.map((it) => [it.line, it]));
  const regroup = <G extends { items: OutlineItem[] }>(g: G | null) => (g ? countGroup({ ...g, items: g.items.map((it) => byLine.get(it.line) ?? it) }) : null);
  // planOutline's milestones are never null, so regroup gives none back
  return tallyOutline({ ...outline, items, milestones: outline.milestones.map(regroup) as Outline['milestones'], finishing: regroup(outline.finishing) });
}

/**
 * The milestones log.md says are done: "M3 done", "M2-M4 done", "M2, M3 and M4 are done", "M5 closed" (not "the M3
 * done audit").
 * @param text log.md
 */
export function loggedClosed(text: string): Set<number> {
  const out = new Set<number>();
  const re = /((?:\bM\d{1,2}\b(?:\s*(?:[-–—]|\bto\b|\bthrough\b|,|\band\b|&)\s*)?)+)\s*(?:(?:is|are)\s+)?(?:now\s+)?(?:done|closed|complete(?:d)?|finished)\b(?!(?:\s+|-)audit\b)/gi;
  for (const m of String(text ?? '').matchAll(re)) {
    let prev = null;
    let range = false;
    for (const t of m[1].matchAll(/M(\d{1,2})|([-–—]|\bto\b|\bthrough\b)/gi)) {
      if (t[2]) {
        range = true;
        continue;
      }
      const n = Number(t[1]);
      if (range && prev !== null) for (let k = Math.min(prev, n); k <= Math.max(prev, n); k++) out.add(k);
      else out.add(n);
      prev = n;
      range = false;
    }
  }
  return out;
}

/**
 * The last critic round (or round `n`): how many of the 13 dimensions are at the bar, and the three lowest. No mean: two
 * rounds are scored by different critics, so a mean that moved is no progress. Null when no round is logged (or round
 * `n` is not). As lint reads it: the scoped extra round's left-out dimensions keep their last earlier score (`carried`:
 * wiki.mts criticRoundScope, from the round's "Scoped round:" line, else its packet in `root`), and a dimension the
 * brief caps (`capped`: dimension → the user's quoted words, wiki.mts briefCapsAt) counts as at the bar and is no
 * "lowest" to raise; `waived` names each capped dimension scored under the bar, with its words.
 */
export function criticSummary(log: ReturnType<typeof criticLog>, project: Record<string, any> | null, n: number | null = null, { capped = new Map<string, string>(), root = null }: { capped?: ReadonlyMap<string, string>; root?: string | null } = {}) {
  const rounds = log?.rounds ?? [];
  const r = n === null ? rounds.at(-1) : rounds.find((x) => x.n === n);
  if (!r) return null;
  const bar = criticBarOf(project, log);
  const own = roundScores(log, r, criticRoundScope(log, root, r.n));
  // roundScores keeps the rubric's order
  const scored = [...own].map(([dim, s]) => ({ dim, score: s.score, from: s.from }));
  const lowest = scored.filter((x) => !capped.has(x.dim)).sort((a, b) => a.score - b.score || CRITIC_DIMENSIONS.indexOf(a.dim) - CRITIC_DIMENSIONS.indexOf(b.dim)).slice(0, 3).map(({ dim, score }) => ({ dim, score }));
  const waived = CRITIC_DIMENSIONS.filter((d) => capped.has(d) && (own.get(d)?.score ?? -1) < bar).map((d) => ({ dim: d, score: own.get(d)?.score ?? null, quote: capped.get(d) ?? '' }));
  const carried = scored.filter((x) => x.from !== r.n).map((x) => ({ dim: x.dim, from: x.from }));
  return {
    round: r.n, atBar: scored.filter((x) => x.score >= bar).length + waived.length, total: CRITIC_DIMENSIONS.length, scored: scored.length + waived.filter((w) => w.score === null).length, bar, lowest,
    ...(waived.length ? { waived } : {}), ...(carried.length ? { carried } : {}),
  };
}

/** "; capped by the brief: Content & variety 4.5 ("One full battle you can win or lose")" for a summary's waived dimensions, else "". */
export function waivedText(s: { waived?: Array<{ dim: string; score: number | null; quote: string }> } | null): string {
  return s?.waived?.length ? `; capped by the brief: ${s.waived.map((w) => `${dimLabel(w.dim)} ${w.score ?? 'not scored'} ("${w.quote.slice(0, 60)}")`).join(', ')}` : '';
}

function readJson(file: string) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/** The round folders r<n> under a .pixelriver/ folder, by number. */
function roundDirs(dir: string) {
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names.map((n) => /^r(\d{1,3})$/.exec(n)).filter(Boolean).map((m) => ({ round: Number(m![1]), dir: path.join(dir, m![0]) })).sort((a, b) => a.round - b.round);
}

/** The JSON records the orchestration of a critic round or done audit may sit in; reviews come from review.mts. */
const ORCHESTRATION_SOURCES = Object.freeze([
  { kind: 'critic', dir: path.join('.pixelriver', 'critic'), files: ['record.json', 'result.json', 'orchestration.json'] },
  { kind: 'audit', dir: path.join('.pixelriver', 'audit'), files: ['record.json', 'result.json', 'orchestration.json'] },
]);
const MODES: ReadonlySet<unknown> = new Set(['workflow', 'subagents', 'single']);
type OrchestrationRecord = { kind: string; round: number | null; mode: string; agents: number | null; fallbackReason: string | null; notReached?: number[] };

/**
 * Which orchestration ran each review, critic round and done audit: reviews through review.mts reviewOrchestration
 * (result.json's orchestration, else the "Ran as:" line of tech/verification.md; no git), critic rounds and audits from
 * the `orchestration: { mode, agents, fallbackReason }` field of their records (.pixelriver/critic/r<n>/, .pixelriver/audit/[r<n>/]).
 * Missing or odd records are skipped.
 */
export function readOrchestration(root: string): OrchestrationRecord[] {
  const out: OrchestrationRecord[] = [];
  const take = (kind: string, round: number | null, rec: { orchestration?: { mode?: unknown; agents?: unknown; fallbackReason?: unknown } | null; result?: unknown; notReached?: unknown } | null) => {
    const o = rec?.orchestration;
    if (!o || typeof o !== 'object' || !MODES.has(o.mode)) return false;
    // a done audit recorded with checks not reached (pixelriver critic record --audit): incomplete, never a pass
    const notReached = kind === 'audit' && rec.result === 'incomplete' && Array.isArray(rec.notReached) ? rec.notReached.filter((n: unknown): n is number => Number.isInteger(n)) : [];
    out.push({ kind, round, mode: o.mode as string, agents: isInt(o.agents) && o.agents > 0 ? o.agents : null, fallbackReason: typeof o.fallbackReason === 'string' && o.fallbackReason.trim() ? o.fallbackReason.trim() : null, ...(notReached.length ? { notReached } : {}) });
    return true;
  };
  for (const r of reviewOrchestration({ cwd: root })) take('review', Number.isInteger(r.round) ? r.round : null, { orchestration: r });
  for (const src of ORCHESTRATION_SOURCES) {
    const base = path.join(root, src.dir);
    const dirs = [...(src.kind === 'audit' ? [{ round: null, dir: base }] : []), ...roundDirs(base)];
    for (const d of dirs) src.files.some((f) => take(src.kind, d.round, readJson(path.join(d.dir, f))));
  }
  return out;
}

/** "review 2: 3 subagents (workflows not allowed)", "critic 1: workflow, 4 agents", "audit: single agent, incomplete (checks 9, 10 not reached)". */
export function orchestrationText(o: OrchestrationRecord) {
  const what = o.mode === 'single' ? 'single agent' : o.mode === 'subagents' ? `${o.agents ?? 'parallel'} subagents` : `workflow${o.agents ? `, ${o.agents} agents` : ''}`;
  const incomplete = o.notReached?.length ? `, incomplete (checks ${o.notReached.join(', ')} not reached)` : '';
  return `${o.kind}${o.round !== null ? ` ${o.round}` : ''}: ${what}${o.fallbackReason ? ` (${o.fallbackReason})` : ''}${incomplete}`;
}

/** The newest record of each kind (review, critic, audit) in readOrchestration's order: how the latest checks ran. */
export function newestChecks(orchestration: OrchestrationRecord[] | null | undefined) {
  const newest = new Map<string, OrchestrationRecord>();
  for (const o of orchestration ?? []) newest.set(o.kind, o);
  return [...newest.values()];
}

/** The wiki health line with the command that lists what it counts. */
export function wikiHealthText(w: ReturnType<typeof wikiHealth>) {
  const next: string[] = [];
  if (w.drift) next.push('pixelriver wiki lint names each (tuning-drift, code-path-missing)');
  if (w.inbox) next.push('pixelriver wiki inbox takes the waiting lines');
  if (w.unfiled?.count) next.push('pixelriver wiki unfiled names each');
  return next.length ? `${w.line} (${next.join('; ')})` : w.line;
}

/** The ticks the task list does not count because their evidence does not resolve, and what to do. */
export function unverifiedText(gaps: ReturnType<typeof evidenceGaps>) {
  const shown = gaps.slice(0, 3).map((g) => `${g.milestone ?? 'plan'} "${clip(g.claim, 50)}" (${g.ref})`);
  return `evidence: ${count(gaps.length, 'ticked task')} not counted as done in the task list: ${shown.join(', ')}${gaps.length > 3 ? ', …' : ''}; ${clip(gaps[0].reason, 220)}; or untick it (pixelriver wiki lint lists each)`;
}

// ------------------------------------------------------------------------------------------- host and consent

/**
 * The host profile's facts for `host` (detectHost, without its card): host, family, version, effort, Ultracode,
 * workflows and why, the task-list tool, the rungs and the pick, parallel agents, and `line`, the effort line the
 * session-start hook and `pixelriver status` print.
 */
export function hostSummary(profile: ReturnType<typeof detectHost>) {
  return {
    host: profile.host,
    name: profile.name ?? null,
    family: profile.family ?? null,
    version: profile.version ?? null,
    effort: profile.effort ?? null,
    effortSource: profile.effortSource ?? null,
    ultracode: profile.ultracode ?? null,
    workflows: profile.workflows,
    workflowsBy: profile.workflowsBy ?? null,
    workflowsWhy: profile.workflowsWhy ?? null,
    taskList: profile.taskList ?? null,
    rungs: profile.rungs ?? [],
    rung: profile.rung?.rung ?? null,
    maxParallelAgents: profile.maxParallelAgents ?? null,
    line: effortLine(profile),
  };
}

/**
 * The Claude Code plugin option `workflows` as host.mts reads it (workflowsOption: on by default in a plugin process).
 * A standing preference only: consent is recorded per project.
 */
export function workflowsPreference(env: Record<string, string | undefined> = process.env) {
  return workflowsOption(env);
}

const ORCHESTRATION_MODES = new Set(['workflow', 'subagents', 'single', 'auto']);
const textOf = (v: unknown) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim() : null);

type Consent = {
  mode: string | null; words: string | null; by: string | null; at: string | null; costNoticeAt: string | null; needed: boolean | null; why: string | null;
  costNotice: 'given' | 'due' | null; preference: ReturnType<typeof workflowsOption>; line: string;
};

/**
 * The orchestration consent the project records (`orchestration: { mode, consent, by, at, costNoticeAt }`) for
 * `consent`: `words` is the user's own words; `needed` whether this host gates workflows on the user's
 * opt-in (null without a host profile or for a host PixelRiver cannot tell); `costNotice` 'given', 'due' (Ultracode, Codex
 * or Copilot fan-out, no notice recorded, and not a single agent the user chose) or null; `preference` the plugin
 * option (workflowsPreference); `line` the text `pixelriver status` and the session-start hook print. CLI output is never
 * consent: only the recorded words are.
 */
export function readConsent(project: Record<string, any> | null, { env = process.env, host = null, now = new Date() }: { env?: Record<string, string | undefined>; host?: ReturnType<typeof hostSummary> | null; now?: Date } = {}) {
  const o = project?.orchestration && typeof project.orchestration === 'object' && !Array.isArray(project.orchestration) ? project.orchestration : {};
  const c: Consent = {
    mode: ORCHESTRATION_MODES.has(o.mode) ? o.mode : null,
    words: textOf(o.consent),
    by: textOf(o.by),
    at: textOf(o.at),
    costNoticeAt: textOf(o.costNoticeAt),
    needed: null,
    why: null,
    costNotice: null,
    preference: workflowsPreference(env),
    line: '',
  };
  if (host) {
    if (host.workflows === 'needs-opt-in' || host.workflowsBy === 'consent') c.needed = true;
    else if (host.workflows === 'allowed' && host.workflowsBy === 'ultracode') [c.needed, c.why] = [false, 'Ultracode is on, which counts as opt-in'];
    else if (host.workflows === 'disabled') [c.needed, c.why] = [false, `workflows are off: ${host.workflowsWhy ?? 'disabled'}; subagents need no opt-in`];
    else if (host.workflows === 'unavailable') [c.needed, c.why] = [false, `${host.host} has no workflow opt-in; its subagents need none`];
    else if (host.workflows === 'allowed') c.needed = false;
  }
  // a single agent the user chose fans nothing out: no notice is due
  const fanOut = host && !(c.mode === 'single' && userChose(c)) && (host.ultracode === true || host.family === 'codex' || host.family === 'copilot');
  c.costNotice = c.costNoticeAt ? 'given' : fanOut ? 'due' : null;
  c.line = consentLine(c, { now });
  return c;
}

/** Did the user pick this mode (by: user)? */
const userChose = (c: Consent) => String(c.by ?? '').toLowerCase() === 'user';

/**
 * What one workflow costs, for the ask (measured figures, never a bare "2x"). A whole build's figures (about
 * 4.1% or 8.4% of a week) describe a build, not the workflow being asked about.
 */
export const WORKFLOW_COST = 'a review workflow measured 0.3-2.6M tokens';

/**
 * `consent: "use workflows" by user at 22:41 (mode workflow); cost notice given at 22:42`, or, with no words recorded on
 * a host that gates workflows, what one costs, to be told once (the host line says when they are allowed: host.mts
 * effortLine). A mode the user already chose without workflows is not asked again.
 */
export function consentLine(c: ReturnType<typeof readConsent>, { now = new Date() }: { now?: Date } = {}) {
  const when = (iso: string | null) => answeredAt(iso, now) ?? iso;
  const who = `${c.by ? ` by ${c.by}` : ''}${c.at ? ` at ${when(c.at)}` : ''}`;
  let s;
  if (c.words) {
    s = `consent: "${clip(c.words, 80)}"${who}${c.mode ? ` (mode ${c.mode})` : ''}`;
  } else {
    const rec = c.mode ? ` (mode ${c.mode}${who})` : '';
    if (c.needed !== false && (c.mode === 'single' || c.mode === 'subagents') && userChose(c)) s = `consent: the user chose ${c.mode === 'single' ? 'a single agent' : 'subagents'}${rec}; workflows stay off unless they ask for them`;
    else if (c.needed) s = `workflow cost${rec}: before the first one, tell the user once what it runs and uses (${WORKFLOW_COST})`;
    else if (c.needed === false) s = `consent: not needed here${rec}${c.why ? ` (${c.why})` : ''}`;
    else s = `consent: none recorded${rec}`;
  }
  if (c.costNotice === 'given') s += `; cost notice given at ${when(c.costNoticeAt)}`;
  else if (c.costNotice === 'due') s += '; cost notice not given yet: tell the user once that multi-agent checks use more of their usage, then pixelriver project set orchestration.costNoticeAt=now';
  if (c.preference !== null) s += `; plugin option workflows: ${c.preference ? 'on' : 'off'} (a standing preference, not this project's consent)`;
  return s;
}

/**
 * The open findings of `pixelriver review status` (ids), or [] when there is no review or it cannot be read. Its git
 * lookup (which files changed since the last review) is off: progress does not show it, and with no git process the
 * line stays fast enough for a status line.
 */
function openReviewIds(root: string) {
  try {
    return reviewStatus({ cwd: root, git: false }).open.map((f) => f.id);
  } catch {
    return [];
  }
}

/** Does plan.md's Current milestone read as done ("None: M1-M8 are done", "All milestones done")? */
export function currentReadsDone(pages: Parameters<typeof currentSays>[0], lines: string[]) {
  if (planSaysDone(pages)) return true;
  const text = (lines ?? []).join(' ');
  return /\b(?:done|complete|completed|finished|closed|shipped)\b/i.test(text) && !saysNotDone(text);
}

/**
 * The milestone a Current milestone text names as the one being worked on: its first M<n> that the text does not call
 * done ("M1 is complete. M2: Street and houses is in progress." → 2; "None: M1-M8 are done." → null). Lint's
 * status-stale and currentMismatch both read it.
 */
export function currentNamed(text: string): number | null {
  const t = String(text ?? '');
  const done = loggedClosed(t);
  for (const m of t.matchAll(/\bM(\d{1,2})\b/gi)) if (!done.has(Number(m[1]))) return Number(m[1]);
  return null;
}

/**
 * What plan.md's Current milestone says, for lint's status-stale and currentMismatch alike: `said`, the milestone it
 * names as being worked on (currentNamed), and `done`, whether it reads as done. Done words about another milestone
 * do not count: "M1 is complete. M2: Street and houses." names M2 and does not read as done.
 * @param lines the Current milestone's lines
 */
export function currentSays(pages: Parameters<typeof planSaysDone>[0], lines: string[]) {
  const text = (lines ?? []).join(' ');
  const said = currentNamed(text);
  return { said, done: currentReadsDone(pages, lines) && (said === null || loggedClosed(text).size === 0) };
}

/**
 * When plan.md's hand-written Current milestone disagrees with the plan: it names another milestone than the first
 * with open tasks, reads as done while tasks are open, or names a milestone after every milestone's tasks are done.
 */
export function currentMismatch(pages: Parameters<typeof currentSays>[0], outline: ReturnType<typeof planOutline>, { stage = null }: { stage?: string | null } = {}) {
  const cur = planCurrentFirst(pages);
  if (!cur) return null;
  const { said, done } = currentSays(pages, cur.lines);
  const c = outline.current;
  if (c && c.id !== FINISHING_ID) {
    if (done) return `plan.md's Current milestone reads as done, but ${c.id} has ${count(c.open, 'open task')}: rewrite it`;
    if (said !== null && `M${said}` !== c.id) {
      const closedSaid = outline.milestones.find((m) => m.n === said && m.open === 0);
      return `plan.md's Current milestone says M${said}, but the first milestone with open tasks is ${c.id}: ${closedSaid ? `M${said}'s tasks are all ticked: pixelriver milestone close M${said} --playable "<what the player can do now>" rewrites it` : 'rewrite it'}`;
    }
    return null;
  }
  if (said !== null && !done && outline.milestones.length) {
    const fix = stage === 'done' ? 'rewrite it to say the game is done' : `pixelriver milestone close M${said} --playable "<what the player can do now>" rewrites it`;
    return `plan.md's Current milestone says M${said}, but every milestone's tasks are done${c ? ' (Finishing is next)' : ''}: ${fix}`;
  }
  return null;
}

/** A tasklist entry's text: at most 80 characters. */
const entryText = (s: unknown) => clip(s, 80);

type TaskEntry = { ids: number[]; id: string; fin?: boolean; content: string; status: 'pending' | 'in_progress' | 'completed'; tasks: OutlineItem[] };

/**
 * The host task list, ready to mirror (update_plan, TaskCreate, todos): one item per milestone plus Finishing, the
 * current milestone expanded into its tasks while the list stays at TASKLIST_MAX or fewer, runs of done (then later)
 * milestones merged when there are too many, and exactly one item in progress unless every item is done. Empty when the
 * plan has no milestone.
 */
export function buildTasklist(outline: ReturnType<typeof planOutline>, { stage = null, max = TASKLIST_MAX }: { stage?: string | null; max?: number } = {}): Array<{ content: string; status: 'pending' | 'in_progress' | 'completed' }> {
  const ms = outline.milestones;
  if (!ms.length) return [];
  const fin = outline.finishing;
  // a milestone titled just "Finishing" ("### M5: Finishing") is kept as the fixed Finishing entry is: never merged,
  // always listed; the fixed entry is listed whenever plan.md has the section, or when no such milestone stands in for it
  const list: TaskEntry[] = ms.map((m) => ({ ids: [m.n], id: m.id, fin: Boolean(m.finishing), content: `${m.id}: ${m.title || 'milestone'}`, status: m.open ? 'pending' : 'completed', tasks: m.items }));
  if (fin || !ms.some((m) => m.finishing)) {
    const finDone = fin ? fin.total > 0 && fin.open === 0 : stage === 'done';
    list.push({ ids: [], id: FINISHING_ID, content: fin ? `Finishing: ${fin.total} fixed tasks` : 'Finishing', status: finDone ? 'completed' : 'pending', tasks: fin?.items ?? [] });
  }
  const curId = outline.current?.id ?? (!fin && stage !== 'done' && list.at(-1)!.status !== 'completed' && ms.every((m) => !m.open) ? FINISHING_ID : null);
  const at = list.findIndex((e) => e.id === curId);
  if (at >= 0) {
    const e = list[at];
    if (e.tasks.length && list.length - 1 + e.tasks.length <= max) {
      const firstOpen = e.tasks.findIndex((t) => !t.closed);
      const tasks: TaskEntry[] = e.tasks.map((t, i) => ({ ids: [], id: e.id, content: `${e.id === FINISHING_ID ? 'Finishing' : e.id}: ${t.claim}`, status: t.closed ? 'completed' : i === firstOpen ? 'in_progress' : 'pending', tasks: [] }));
      if (firstOpen < 0) tasks[0].status = 'in_progress';
      list.splice(at, 1, ...tasks);
    } else {
      e.status = 'in_progress';
    }
  }
  // too many milestones: merge runs of done ones from the top, then of later ones from the bottom
  const merge = (i: number, status: TaskEntry['status'], label: string) => {
    const [a, b] = [list[i], list[i + 1]];
    const ids = [...a.ids, ...b.ids].sort((x, y) => x - y);
    list.splice(i, 2, { ids, id: a.id, content: `M${ids[0]}-M${ids.at(-1)}: ${label}`, status, tasks: [] });
  };
  while (list.length > max) {
    const mergeable = (e: TaskEntry | undefined, status: TaskEntry['status']) => e?.status === status && e.ids.length > 0 && !e.fin;
    const done = list.findIndex((e, k) => mergeable(e, 'completed') && mergeable(list[k + 1], 'completed'));
    if (done >= 0) {
      merge(done, 'completed', 'done');
      continue;
    }
    let later = -1;
    for (let k = list.length - 2; k >= 0; k--) {
      if (mergeable(list[k], 'pending') && mergeable(list[k + 1], 'pending')) {
        later = k;
        break;
      }
    }
    if (later < 0) break;
    merge(later, 'pending', 'later milestones');
  }
  // still too many (milestones closed out of order, done and open alternating): every pending milestone after the
  // current one in one "later milestones" item, then every done one in one "done" item; Finishing always stays
  if (list.length > max) gather(list, (e, k) => e.status === 'pending' && e.ids.length && !e.fin && k > list.findIndex((x) => x.status === 'in_progress'), 'pending', 'later milestones');
  if (list.length > max) gather(list, (e) => e.status === 'completed' && e.ids.length && !e.fin, 'completed', 'done');
  if (list.length > max) {
    const fin = list.findLastIndex((e) => e.id === FINISHING_ID || e.fin);
    if (fin >= max) list.splice(max - 1, list.length - max + 1, list[fin]);
  }
  return list.slice(0, max).map((e) => ({ content: entryText(e.content), status: e.status }));
}

/** "M4, M6-M9": milestone numbers as runs. */
function idsLabel(ids: number[]) {
  const runs: Array<[number, number]> = [];
  for (const n of [...ids].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  return runs.map(([a, b]) => (a === b ? `M${a}` : `M${a}-M${b}`)).join(', ');
}

/** Replace the milestone entries `pick` selects (two or more) with one entry at the first one's place. */
function gather(list: TaskEntry[], pick: (e: TaskEntry, k: number) => unknown, status: TaskEntry['status'], label: string) {
  const at = list.map((e, k) => (pick(e, k) ? k : -1)).filter((k) => k >= 0);
  if (at.length < 2) return;
  const ids = at.flatMap((k) => list[k].ids);
  const entry = { ids, id: list[at[0]].id, content: `${idsLabel(ids)}: ${label}`, status, tasks: [] };
  for (const k of [...at].reverse()) list.splice(k, 1);
  list.splice(at[0], 0, entry);
}

/**
 * The one-sentence progress line for the owner and the agent, which `pixelriver milestone close` hands the owner at each
 * close: "M3 Street and houses: 4 of 6 tasks; plan 14 of 26; 1:52 of 4:00 used; critic r2 (5 of 13 at 8+); next:
 * <task>", plus late milestones, open review findings, how the newest review, critic round and audit
 * ran ("checks ran as review 2: 3 subagents (workflows not allowed)") and dead helpers when there are any.
 */
export function progressLine(p: ReturnType<typeof computeProgress>) {
  const { head, facts, next } = progressParts(p);
  return [...head, ...facts, ...next].join('; ');
}

/**
 * The progress line in its three parts: `head` (done, the current milestone and its tasks), `facts` (the plan count,
 * the game's style, the clock, late milestones, the critic round, open review findings, how the newest checks ran, the
 * helpers) and `next` (the next task). The session-start hook says the head and the next task on its first line and
 * the facts on a line of their own.
 */
export function progressParts(p: ReturnType<typeof computeProgress>): { head: string[]; facts: string[]; next: string[] } {
  const head = [];
  const parts = [];
  const c = p.current;
  if (p.stage === 'done') head.push('done');
  if (c) head.push(`${c.id === FINISHING_ID ? 'Finishing' : `${c.id}${c.title ? ` ${clip(c.title, 50)}` : ''}`}: ${c.done} of ${c.total} tasks`);
  else if (!p.milestones.length) head.push('no plan milestones yet');
  else if (p.stage !== 'done' && p.plan.done === p.plan.total) head.push('every plan task closed');
  if (p.plan.total) parts.push(`plan ${p.plan.done} of ${p.plan.total}`);
  // the style by its id alone (a status line is short); a record that does not read says so
  if (p.style.state === 'ok') parts.push(`style ${p.style.style.id}`);
  else if (p.style.state === 'invalid') parts.push('style: project.json style does not read (pixelriver styles use <id>)');
  const b = p.budget;
  if (b) {
    if (b.elapsed === null) parts.push(`${fmtClock(b.total)} budget, clock not started`);
    else parts.push(`${fmtClock(b.elapsed)} of ${fmtClock(b.total)} used${b.done ? '' : b.elapsed >= b.total ? ' (past the budget)' : ''}`);
  }
  for (const m of p.late ?? []) parts.push(`behind: ${m.id} (by ${fmtClock(m.by)}) has ${m.open} open`);
  if (p.critic) parts.push(`critic r${p.critic.round} (${p.critic.atBar} of ${p.critic.total} at ${p.critic.bar}+)`);
  if (p.review.open.length) parts.push(`review: ${p.review.open.length} open (${p.review.open.slice(0, 4).join(', ')}${p.review.open.length > 4 ? ', …' : ''})`);
  const checks = newestChecks(p.orchestration);
  if (checks.length) parts.push(`checks ran as ${checks.map(orchestrationText).join(' · ')}`);
  // dead or past its box by its box and notes, or finished with no `pixelriver agent done`: named, with both ways out. A
  // helper the host tracks may still be at work however late it is, so it is never called dead here
  const dying = (a: (typeof p.background)[number]) => a.state === 'dead' && !('agentId' in a);
  const names = (list: string[]) => `${list.slice(0, 4).join(', ')}${list.length > 4 ? ', …' : ''}`;
  const dead = p.background.filter(dying).map((a) => a.name);
  const over = p.background.filter((a) => a.state === 'over-box' || (a.state === 'dead' && !dying(a))).map((a) => a.name);
  const out = p.background.length - dead.length - over.length;
  if (dead.length) parts.push(`${count(dead.length, 'helper')} dead (${names(dead)}): relaunch the missing items, or pixelriver agent done <name> if it finished`);
  if (over.length) parts.push(`${count(over.length, 'helper')} past their box (${names(over)}): use what their notes hold, or pixelriver agent done <name> if it finished`);
  if (out) parts.push(`${count(out, 'helper')} out`);
  if (p.immediate) head.unshift(p.immediate + (p.folder ? ' · folder ' + p.folder : ''));
  return { head, facts: parts, next: p.next ? [`${p.immediate ? 'planned' : 'next'}: ${clip(p.next, 70)}`] : [] };
}

/**
 * What a session hears first: "PixelRiver: Moonlit Orchard · building · M2 2 of 4 · next: Fireflies gather near lit
 * lanterns" (the game, its stage, the current milestone's tasks, the next task), at most one line.
 */
export function sessionLine(p: ReturnType<typeof computeProgress>) {
  const c = p.current;
  const now = c ? `${c.id === FINISHING_ID ? 'Finishing' : c.id} ${c.done} of ${c.total}` : !p.milestones.length ? 'no plan milestones yet' : p.stage !== 'done' && p.plan.done === p.plan.total ? 'every plan task closed' : null;
  const parts = [p.title ?? '(untitled)', p.immediate, p.folder ? 'folder ' + p.folder : null, p.stage ?? 'no stage set', now, p.next ? `${p.immediate ? 'planned' : 'next'}: ${clip(p.next, 100)}` : null];
  return `PixelRiver: ${parts.filter(Boolean).join(' · ')}`;
}

/**
 * The lanes on one line for a session's start: "lanes: Works open · Looks open · Owner open (core loop not judged
 * yet)". The owner's lane says why it is open (only the owner can close it); Works and Looks are told in full by
 * `pixelriver status`.
 */
export function lanesHookLine(l: NonNullable<ReturnType<typeof computeLanes>>) {
  const word = (x: { met: boolean | null }) => (x.met === true ? 'met' : x.met === null ? 'stand-in' : 'open');
  // the owner's reason without its asides, up to its first clause: the brackets hold no brackets
  const why = l.owner.met === true ? '' : String(l.owner.text ?? '').replace(/\s*\([^()]*(?:\([^()]*\)[^()]*)*\)/g, '').split(';')[0].trim();
  return `lanes: Works ${word(l.works)} · Looks ${word(l.looks)} · Owner ${word(l.owner)}${why ? ` (${clip(why, 80)})` : ''}`;
}

// ------------------------------------------------------------------------------------------- the three lanes

/** The newest full scenario run `pixelriver scenario run` remembered (scenarios.mts LAST_GREEN). */
export const LAST_GREEN = path.join('.pixelriver', 'scenarios', 'last-green.json');


/**
 * Where Game Targets stand, for `pixelriver status` (pixelriver-target-art references/game-targets.md): null before the first lock;
 * `{ invalid: true }` when the file does not read.
 */
export function targetsSummary(root: string): { invalid?: boolean; weighted?: number; accepted?: number; counted?: number; unscored?: number; findings?: number; unjudged?: string[]; aim?: { set: boolean; met: boolean; asBefore?: boolean; below: number; min: number; importance: number; floor: number }; left?: ReturnType<typeof checkTargets>['below']; diminishing?: boolean; decided?: string | null; complete?: boolean } | null {
  const read = readTargets(root);
  if (!read.ok) return { invalid: true };
  if (!read.data?.locks?.length) return null;
  const c = checkTargets(read.data);
  return { weighted: c.weighted, accepted: c.accepted, counted: c.counted, unscored: c.unscored.length, findings: c.openFindings.length, unjudged: c.unjudged ?? [], aim: { set: c.aim.set, met: c.aim.met, asBefore: c.aim.asBefore, below: c.aim.failing.length, min: c.aim.min, importance: c.aim.importance, floor: c.aim.floor }, left: c.below, diminishing: c.diminishing, decided: c.decided?.choice ?? null, complete: c.complete };
}
export type Lane = { met: boolean|null, text: string, reports?: number };

/**
 * Works, Looks and Owner, apart ("29 tests pass" is not "the game is good"): Works from the newest full scenario
 * run and the open review findings, Looks from the last critic round, Owner from the owner's verdicts (verdicts.mts;
 * hands-off with no core-loop verdict: "not judged by you", met null). Done needs all three met, or says which is open;
 * a build marked done on a time budget with a lane open is done under (or past) the budget with that lane open, and the
 * final note and its last message say so (wiki-records.mts doneStanding).
 * @param [opts] `outline` and `logText` (log.md) date the
 *   core loop, so the Owner lane counts only the owner's reports since then (owner-reports.mts reportsFor)
 */
export function computeLanes(root: string, project: Record<string, any> | null, { critic = null, reviewOpen = null, env = process.env, outline = null, logText = '' }: {
  critic?: ReturnType<typeof criticSummary> | null; reviewOpen?: number | null; env?: Record<string, string | undefined>;
  outline?: ReturnType<typeof planOutline> | null; logText?: string;
} = {}): { works: Lane; looks: Lane; owner: Lane; open: string[]; line: string } {
  const green = readJson(path.join(root, LAST_GREEN));
  const when = (iso: unknown) => (typeof iso === 'string' && iso.length >= 16 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : 'a while ago');
  let works;
  if (!green) works = { met: false, text: 'no full scenario run recorded yet (pixelriver scenario run)' };
  else if (green.ok === true) works = { met: true, text: `the last full scenario run passed (${Number.isInteger(green.passed) ? `${green.passed} scenarios, ` : ''}${when(green.at)})` };
  else works = { met: false, text: `the last full scenario run failed (${when(green.at)})` };
  if (reviewOpen) works = { met: false, text: `${works.text}; ${count(reviewOpen, 'open review finding')}` };
  // the scenario gate's GPU records (runs.json): a frame blank or a failure only on the GPU keeps Works open until a
  // later check passes it, whatever the full run after it could check; what the check owes a look is said
  const gpu: { failed: string[]; pending: string[]; stale?: ReturnType<typeof gpuRecords>['stale'] } = (() => {
    try {
      return gpuRecords(root);
    } catch {
      return { failed: [], pending: [] };
    }
  })();
  const names = (list: string[]) => `${list.slice(0, 3).join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`;
  const gone = gpu.failed.filter((n) => gpu.stale?.[n]);
  if (gpu.failed.length) works = { met: false, text: `${works.text}; GPU check failed ${names(gpu.failed)} (blank or failing only on the GPU) until a check passes it${gone.length ? ` (${names(gone)}: the scenario is renamed or gone, which does not clear it)` : ''}` };
  else if (gpu.pending.length) {
    const open = pendingPictures(root);
    const seen = open.filter((x) => x.pictures.length);
    const unseen = open.filter((x) => !x.pictures.length).map((x) => x.name);
    const parts = [
      ...(unseen.length ? [`GPU check pending for ${names(unseen)} (the gate's own replay: the next pixelriver scenario run --changed or --all runs it; nothing to do by hand)`] : []),
      ...(seen.length ? [`GPU check could not compare ${names(seen.map(pictureText))} with software yet: look at the picture${seen.length === 1 ? '' : 's'}, and when it is meant: ${meantCommand(seen.length === 1 ? seen[0].name : '<name>')}`] : []),
    ];
    works = { ...works, text: [works.text, ...parts].join('; ') };
  }
  // the feel contract as the newest scenario run measured it, and which bots played (a reachability bot proves no feel)
  const feel = feelSummary(readJson(path.join(root, FEEL_LATEST_FILE)));
  if (feel) works = { met: works.met && !feel.missed, text: `${works.text}; ${feel.text}` };
  // a scoped extra round says which dimensions it carried, and a cap names the user's words, so the waiver shows
  const carriedText = critic?.carried?.length ? ` (scoped round: ${critic.carried.length} carried from earlier rounds)` : '';
  const criticText = critic ? `critic round ${critic.round}: ${critic.atBar} of ${critic.total} at ${critic.bar}+${carriedText}${critic.lowest.length && critic.atBar < critic.total ? ` (lowest: ${critic.lowest.map((d) => `${dimLabel(d.dim)} ${d.score}`).join(', ')})` : ''}${waivedText(critic)}` : null;
  // the newer of the last critic round and the newest scene round decides (look-lane.mts)
  const { met: looksMet, text: looksText } = looksLane(root, { critic, criticText, criticMet: Boolean(critic) && critic!.scored === critic!.total && critic!.atBar === critic!.total, git: false });
  // the '!': looksLane gives criticText back as its text only when critic is set (look-lane.mts:105), and criticText is a
  // string whenever critic is (its const above); every other text it returns is a template string
  const looks = { met: looksMet, text: looksText! };
  let owner;
  try {
    const handsOff = handsOffReason(project, env);
    // the owner's play reports in brief.md count as played, not as a verdict (owner-reports.mts)
    const o: Lane = withOwnerReports(ownerLane(readVerdicts(root), { handsOff }), reportsFor(root, { outline, logText }), { handsOff });
    owner = { met: o.met, text: o.text, ...(o.reports ? { reports: o.reports } : {}) };
  } catch {
    owner = { met: false, text: 'verdicts could not be read (pixelriver/wiki/verdicts.md)' };
  }
  const lanes = { works, looks, owner };
  const open = Object.entries(lanes).filter(([, l]) => l.met === false).map(([k]) => k[0].toUpperCase() + k.slice(1));
  return { ...lanes, open, line: lanesText(lanes) };
}

/** feel.mts FEEL_LATEST, by path (the status line loads no feel code). */
const FEEL_LATEST_FILE = path.join('.pixelriver', 'feel', 'latest.json');

/**
 * The feel contract's last measure for the Works lane: "feel 5 of 6 rows met, 1 unmeasured (bots: novice experience,
 * expert reachability)", and `missed` (rows measured outside their target). Null with no measured rows.
 * @param latest .pixelriver/feel/latest.json
 */
export function feelSummary(latest: { rows?: unknown; bots?: unknown } | null) {
  const rows = Array.isArray(latest?.rows) ? latest.rows.filter((r) => r && typeof r === 'object') : [];
  const passed = rows.filter((r) => r.pass === true).length;
  const missed = rows.filter((r) => r.pass === false).length;
  if (!passed && !missed) return null;
  const unmeasured = rows.filter((r) => r.pass !== true && r.pass !== false && r.measured == null).length;
  // latest is there: a null latest has no rows, so it returned above
  const bots = [...new Map((Array.isArray(latest!.bots) ? latest!.bots : []).filter((b) => b && b.id).map((b) => [`${b.id} ${b.proof ?? '?'}`, `${b.id} ${b.proof ?? '?'}`])).values()];
  return { missed, text: `feel ${passed} of ${passed + missed} rows met${unmeasured ? `, ${unmeasured} unmeasured` : ''}${bots.length ? ` (bots: ${bots.slice(0, 4).join(', ')})` : ''}` };
}

/** "Works met (…) · Looks open (…) · Owner open (…)": a lane met, open, or "stand-in" (hands-off: nobody judged). */
export function lanesText(l: { works: Lane; looks: Lane; owner: Lane }) {
  const word = (x: Lane) => (x.met === true ? 'met' : x.met === null ? 'stand-in' : 'open');
  return ([['Works', l.works], ['Looks', l.looks], ['Owner', l.owner]] as const).map(([k, x]) => `${k} ${word(x)} (${x.text})`).join(' · ');
}

/** Done and total of a checklist (ticked, or "n/a:" / "left open:"); null when the page or section has none. */
function checklistCount(page: BundlePage | null, section: RegExp | null) {
  if (!page || page.error) return null;
  const items = checklistItems(page, section);
  if (!items.length) return null;
  return { done: items.filter((it) => it.ticked || OPEN_OK_RE.test(it.text)).length, total: items.length };
}

/** The next step for what the owner sent on the look (game-start.mts), before the build and beside one that runs. */
function sentLookAction(look: SentLook, before: boolean): string {
  if (look.state === 'recovery') return `Recover the look review history${before ? ' before building' : ''} · pixelriver status`;
  if (look.ended) return `Confirm the decision for ended look round ${look.round}`;
  if (look.pending) return `The owner sent look round ${look.round} · pixelriver turn wait --only mark --timeout 1s`;
  return `pixelriver targets summary <file.md> ${look.replyTo ? `--reply-to ${look.replyTo}` : `--round ${look.round}`}`;
}

/** Read only existing records in the detected project. A sent reply is input to interpret, never consent by itself. */
export function resumeStart(root: string, env: Record<string, string | undefined>, readRound: typeof startRound) {
  try {
    const project = readProject(root);
    const standing = beforeBuild(root, project) ? readRound(root, { env }) : null;
    const start = startStatus(root, project, { env, round: standing });
    // a press on a design that changed since is no round to read or wait on: the start line and the next step say it
    const round = standing?.lapsed ? null : standing;
    const press = pressOf(project, standing);
    // once the build runs, only what the owner sent on the look and nobody answered comes before the plan
    if (start?.state !== 'before') return { start, round, action: start?.state === 'started' && start.look ? sentLookAction(start.look, false) : null };
    const { by, look, design } = start;
    const read = round ? `pixelriver home --wait-for ${round.round} --json` : '';
    const review = Boolean(round?.plan.review);
    const withOwner = (round: number, ended?: true) => (ended ? `Confirm ended look round ${round} with the owner` : `Await marks on look round ${round} · pixelriver turn`);
    // with nobody to ask, the pages and the plan are the agent's own to write, and they come before the stage
    const alone = (start: string) => (design.length ? 'Write the pages and the plan before building · pixelriver guide one-shot --section "A hands-off build"' : `${start} · pixelriver project set stage=building`);
    const action = () => {
      if (by === 'unattended') return alone('Unattended start');
      if (by === 'hands-off-here') return 'Confirm hands-off authority on this machine before building';
      if (look.state === 'recovery' || look.state === 'unanswered') return sentLookAction(look, true);
      // what they typed on the design stays named after an edit or a compaction in the middle of it. A new frame they
      // asked for is settled first, since the design goes back to them with its look locked
      if (round?.state === 'sent' && round.decision === 'revise' && !round.chatPending) {
        const open = by !== 'owner' ? null : look.state === 'with-owner' ? withOwner(look.round, look.ended) : look.state === 'answered' && !look.svg ? `Settle the look after round ${look.round}` : null;
        if (open) return `${open} · then the changes they typed on the design, before it goes back to them: ${read}`;
        return `Apply the changes they asked for${by === 'owner' ? ', then send the design again' : ''} · ${read}`;
      }
      if (by === 'hands-off') return alone('Hands-off start');
      // an ordered build waits for no interview, review or look round, but a question they sent from Studio is answered
      if ((round?.state === 'pending' && by !== 'ordered') || round?.chatPending) {
        const state = round.chatPending ? 'Studio chat' : review ? 'Design review' : 'Interview';
        return `${state} · ${read}`;
      }
      if (look.state === 'with-owner' && by !== 'ordered') return withOwner(look.round, look.ended);
      if (start.interview) return `Open the interview · ${interviewCommand(env)} (they ordered a build: pixelriver guide one-shot)`;
      // the frame in their brief is locked before the pages: they are written from it
      if (by === 'owner' && start.brief && look.state === 'none') {
        const then = start.design.length ? ', then write the design' : '';
        return round?.state === 'sent' && !review && !round.collected ? `Read the brief they sent, lock the frame they picked${then} · ${read}` : `Lock the frame they picked in Studio${then} · pixelriver guide game-targets --section "4. The lock"`;
      }
      if (start.design.length) return 'Complete the design before building · pixelriver guide design-round';
      if (by === 'ordered') return 'Ordered start · pixelriver project set stage=building';
      if (!lookSettled(look)) return look.state === 'answered' ? `Settle the look after round ${look.round} · pixelriver status` : 'Settle the look with the owner before building · pixelriver status';
      if (press && (press.state === 'lapsed' || press.state === 'void')) return 'Send the design to the owner again: their Approve and build no longer counts · pixelriver guide studio-interview --section "The design review"';
      if (round?.state === 'sent' && review) return `Act on their yes to the design · ${read}`;
      return `Get the owner's yes to the design before building · pixelriver guide ${start.brief ? 'studio-interview --section "The design review"' : 'design-round --section "1. The round"'}`;
    };
    return { start, round, action: action(), folder: gameHash(root).slice(0, 8) };
  } catch {
    return { start: null, round: null, action: 'Check the project and start records before continuing · pixelriver status' };
  }
}

/**
 * Everything PixelRiver tracks about where a build stands, read fresh from pixelriver/project.json and the wiki.
 * `budget` is null without a time budget; `critic` null before the first logged round; `hooks` null when no PixelRiver hook
 * ran here (hooks/index.mts hooksStatus: { lastEvent, host, at, ageMin }); `unverified` the ticks whose evidence does
 * not resolve (the task list counts them as open); `consent` the recorded orchestration consent (readConsent);
 * `notConfirmed` the consent keys project.json sets that the user has not confirmed on this machine (machine-record.mts
 * unconfirmedConsents: every reader here takes them as unset); `wiki`
 * (wiki-owners.mts wikiHealth) and `host` (hostSummary of detectHost) are null unless asked for, and
 * `unverified` and `tasklist` are lazy unless full status or session orientation requests `verify` for the next action;
 * `verify: 'skip'` takes every tick as it stands (`unverified` empty, the task list plan.md's own), with no walk at all.
 * The line alone skips the walk of .pixelriver/. Throws when `root` is not a PixelRiver project.
 * @param root project root
 * @param [opts] `review: false` skips the open review findings; `wiki`: true
 *   reads git for the health line's history facts (cached until HEAD moves), 'cached' only the cache (hooks); `host`:
 *   true, or detectHost options (hint, userHome, home, managedSettings, cards, tools); `env` for the host profile and
 *   the plugin option
 */
export function computeProgress(root: string, { now = new Date(), review = true, wiki = false, host = false, env = process.env, resume, verify = false }: {
  now?: Date; review?: boolean; wiki?: boolean | 'cached'; host?: boolean | Record<string, any>;
  env?: Record<string, string | undefined>;
  resume?: ReturnType<typeof resumeStart>;
  verify?: boolean | 'skip';
} = {}) {
  // as the user's yes on this machine stands: a hands-off build or a workflow consent a cloned or copied project.json
  // names, and nobody confirmed here, is unset (machine-record.mts), and `notConfirmed` names it
  const { project, unconfirmed: notConfirmed } = grantedView(root, readProject(root), { env });
  const wikiRoot = wikiRootFor(root, project);
  const read = (rel: string) => {
    try {
      return readWikiPage(wikiRoot, rel);
    } catch {
      return null;
    }
  };
  const pages = ['plan.md', 'polish/juice.md', 'design/progression.md', 'game.md'].map(read).filter(Boolean) as BundlePage[];
  const page = (rel: string) => pages.find((p) => p.path === rel && !p.error) ?? null;
  const plan = page('plan.md');
  const outline = planOutline(plan);
  // log.md only grows with the game: Home's server asks for it every poll, so it is read again only once it changed
  const logText = memoText(path.join(wikiRoot, 'log.md'));
  const closed = loggedClosed(logText);
  const stage = typeof project.stage === 'string' ? project.stage : null;
  const facts = budgetFacts(pages, project, root);
  const report = budgetReport(project, { now, ...facts });
  const juice = page('polish/juice.md');
  const critic = criticSummary(juice ? criticLog(juice.body) : null, project, null, { capped: briefCapsAt(root, project), root });
  let budget = null;
  let late: Array<{ id: string; by: number; open: number; first: string }> = [];
  if (report.set) {
    const c = report.clock;
    budget = { elapsed: c.known ? c.elapsed : null, total: c.total, left: c.known ? c.left : null, done: Boolean(c.done) };
    if (c.known && !c.done && !c.finishingDue && stage !== 'finishing' && stage !== 'done') {
      late = lateMilestones(plan, c).map((m) => ({ id: `M${m.n}`, by: m.by, open: m.open, first: m.first }));
    }
  }
  let health = null;
  if (wiki) {
    try {
      health = wikiHealth(root, { git: wiki === 'cached' ? 'cached' : true });
    } catch {
      health = null;
    }
  }
  let hostInfo = null;
  if (host) {
    try {
      hostInfo = hostSummary(detectHost({ env, root, now, ...(typeof host === 'object' ? host : {}) }));
    } catch {
      hostInfo = null;
    }
  }
  // Only status and host orientation project the immediate obligation. The plan's next task
  // stays intact for consumers computing milestones and evidence independently of startup.
  const immediateFor = (plan: typeof outline) => {
    const preceding = resume && stage !== 'done' ? plan.milestones.find((m) =>
      !m.open && !closed.has(m.n) && (!plan.current || m.line < plan.current.line)) : null;
    return resume?.action || (preceding ? `pixelriver milestone close ${preceding.id} --playable "<what the player can do now>"` : null);
  };
  const p = {
    stage, immediate: immediateFor(outline), ...(resume?.folder ? { folder: resume.folder } : {}),
    title: typeof project.title === 'string' ? project.title : null,
    // the game's art style (project.json `style`, game-style.mts): none, a record, or why it does not read
    style: readGameStyle(project),
    budget,
    plan: { done: outline.done, total: outline.total },
    milestones: outline.milestones.map((m) => ({ id: m.id, title: m.title, done: m.done, total: m.total, closed: closed.has(m.n), by: m.by, line: m.line })),
    finishing: outline.finishing ? { done: outline.finishing.done, total: outline.finishing.total, line: outline.finishing.line } : null,
    current: outline.current ? { id: outline.current.id, title: outline.current.title, open: outline.current.open, done: outline.current.done, total: outline.current.total } : null,
    next: outline.next,
    mismatch: currentMismatch(pages, outline, { stage }),
    late,
    polish: checklistCount(juice, null) ?? { done: 0, total: 0 },
    gameplay: checklistCount(page('design/progression.md'), /^gameplay checklist\b/i) ?? { done: 0, total: 0 },
    critic,
    criticLast: facts.criticLast ?? null,
    targets: targetsSummary(root),
    look: lookSummary(root, { git: false }),
    review: { open: review ? openReviewIds(root) : [] },
    background: agentStates(root, now),
    tracks: trackReadiness(root, { now }),
    orchestration: readOrchestration(root),
    consent: readConsent(project, { env, host: hostInfo, now }),
    notConfirmed,
    hooks: hooksStatus(root, { now }),
    unverified: [] as ReturnType<typeof evidenceGaps>,
    wiki: health,
    host: hostInfo,
    tasklist: [],
    lanes: null as ReturnType<typeof computeLanes> | null,
    line: '',
  };
  p.lanes = computeLanes(root, project, { critic, reviewOpen: review ? p.review.open.length : null, env, outline, logText });
  // Share one walk of .pixelriver/ across orientation, unverified and the task list.
  let gaps: ReturnType<typeof evidenceGaps> | null = verify === 'skip' ? [] : null;
  const gapsNow = () => {
    if (gaps === null) {
      try {
        gaps = evidenceGaps(root, outline);
      } catch {
        gaps = [];
      }
    }
    return gaps;
  };
  lazy(p, 'unverified', gapsNow);
  const verified = verify === true && stage !== 'done' ? withEvidence(outline, gapsNow()) : null;
  if (verified && verified !== outline) {
    p.immediate = immediateFor(verified);
    if (p.mismatch) p.mismatch = currentMismatch(pages, verified, { stage });
  }
  lazy(p, 'tasklist', () => {
    const checked = verified ?? withEvidence(outline, gapsNow());
    const immediate = immediateFor(checked);
    if (!immediate || !outline.milestones.length) return buildTasklist(checked, { stage });
    const list = buildTasklist(checked, { stage, max: TASKLIST_MAX - 1 });
    for (const item of list) if (item.status === 'in_progress') item.status = 'pending';
    return [{ content: entryText(immediate), status: 'in_progress' }, ...list];
  });
  // p.lanes is computeLanes' answer from above (nothing after it sets lanes again)
  p.line = progressLine(p as typeof p & { lanes: ReturnType<typeof computeLanes> });
  return p as typeof p & { lanes: ReturnType<typeof computeLanes> };
}

/**
 * Make `obj[key]` an enumerable property computed on its first read (or replaced by a write), then a plain value:
 * JSON, spreads and deep-equal comparisons see it like any other field.
 */
function lazy(obj: object, key: string, compute: () => unknown) {
  const settle = (value: unknown) => Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
  Object.defineProperty(obj, key, {
    enumerable: true,
    configurable: true,
    get() {
      const value = compute();
      settle(value);
      return value;
    },
    set: settle,
  });
}
