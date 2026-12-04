// Plan lint rules: what plan.md, log.md, brief.md and the review records say about the build agree.
//   request-unplanned   a request made during the build (brief.md) with no "(later request)" Asked-for line, and such
//                       a line with no plan task
//   status-stale        plan.md's Current milestone still names a milestone or a "Next:" step once the stage is done
//                       or every task is closed, or names M<n> whose tasks are all closed while a later one (or
//                       Finishing) has open tasks
//   milestone-unclosed  a milestone whose tasks are all closed has no "M<n> done" line in log.md while a later
//                       milestone has ticks or more than one commit landed since its last tick; at Finishing every
//                       milestone without one
//   milestone-uncommitted  an "M<n> done" line in log.md with no commit subject that closes M<n>, where git can tell
//                       (milestone close logs the close before the gate commit it prints: a red gate and an ended
//                       session leave a wiki that says done over no commit); before stage done, always a warning
//   review-open         correctness-review findings neither logged as fixed nor refuted
// Each other rule is a warning while building and an error at Finishing or done.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { BRIEF_FILE, gitCall, planCurrentFirst } from './wiki.mts';
import { FINISHING_ID, clip, currentSays, loggedClosed, planOutline } from './progress.mts';
import { askedFor, askedItems, requestBlocks, taskFor } from './wiki-request.mts';
import { reviewStatus } from './review.mts';
import { count as countOf } from './output.mts';

/** A lint finding, in the shape wiki.mts reads. */
type Finding = { path: string; line?: number; rule: string; severity: string; message: string };
/** A plan page or log page as these rules read it (pageOf). */
type Page = { path: string; text: string; body: string; bodyLine: number; error: null };
/** A plan milestone as progress.mts planOutline gives it (the fields these rules read). */
type Milestone = { n: number; id: string; title: string; line: number; open: number; finishing: boolean; items: Array<{ line: number; ticked: boolean }> };

/**
 * A page from ctx.readPage as lint's page shape: `{ path, text, body, data, bodyLine }` (null when missing).
 */
function pageOf(ctx: { readPage: (rel: string) => unknown }, rel: string) {
  let p: unknown = null;
  try {
    p = ctx.readPage?.(rel) ?? null;
  } catch {
    p = null;
  }
  if (!p || typeof p !== 'object' || !('text' in p) || typeof p.text !== 'string') return null;
  const line = 'bodyLine' in p ? p.bodyLine : undefined;
  const bodyLine = typeof line === 'number' && Number.isInteger(line) && line > 0 ? line : 1;
  const body = 'body' in p && typeof p.body === 'string' ? p.body : p.text.split('\n').slice(bodyLine - 1).join('\n');
  const data = ('frontmatter' in p ? p.frontmatter : undefined) ?? ('data' in p ? p.data : undefined) ?? {};
  return { path: rel, text: p.text, body, data, bodyLine, error: null };
}

/** The brief's text (project-relative pixelriver/sources/brief.md), or null. */
function briefText(root: string) {
  try {
    return readFileSync(path.join(root, ...BRIEF_FILE.split('/')), 'utf8');
  } catch {
    return null;
  }
}

/**
 * request-unplanned: the request blocks of brief.md against design/scope.md `## Asked for` (and `## In` items with a
 * [^request] footnote) and plan.md; a block marked "n/a:" (it asks for no change) or "tune:" (only a value changed: its
 * feel row and the commit record it) needs neither. Each request is planned with `pixelriver wiki request`: a hand
 * mark on a plan line plans nothing.
 */
export function requestUnplanned({ brief, scope, plan, severity }: { brief: string | null; scope: Page | null; plan: Page | null; severity: string }) {
  const out: Finding[] = [];
  if (!brief) return out;
  const asked = scope ? askedItems(scope.text) : [];
  const tasks = planOutline(plan).items;
  for (const b of requestBlocks(brief)) {
    if (b.na || b.tune || !b.parts.length) continue;
    const missing = b.parts.filter((part) => !askedFor(asked, b, part));
    if (!missing.length) continue;
    const at = b.time ? `--at "${b.time}"` : '"<the request, word for word>"';
    out.push({
      path: BRIEF_FILE,
      line: b.line,
      rule: 'request-unplanned',
      severity,
      message: `"${clip(b.heading, 70)}" has no "(later request)" line in design/scope.md ## Asked for${b.parts.length > 1 ? ` for ${missing.length} of its ${b.parts.length} parts` : ''} (first: "${clip(missing[0], 80)}"): pixelriver wiki request ${at} --task "<task> — accept: <in-game observable>" writes the Asked-for line and the plan task; for a message that asks for no change, pixelriver wiki request ${at} --na "<why>"; for a value tweak, pixelriver wiki request ${at} --tune "<what> <old> → <new>"`,
    });
  }
  // every later Asked-for line (matched to a request or written by hand) needs its plan task
  for (const item of asked.filter((a) => a.later && !a.inScope)) {
    if (taskFor(tasks, item)) continue;
    out.push({
      path: 'design/scope.md',
      line: item.line,
      rule: 'request-unplanned',
      severity,
      message: `Asked for "${clip(item.text, 90)}" is a later request with no plan task: add one with a measurable accept (a look request: a pixelriver compare axis with numbers): pixelriver wiki request ${item.time ? `--at "${item.time}"` : '"<the request>"'} --task "<task> — accept: <observable>" [--milestone M<n>]`,
    });
  }
  return out;
}

/** status-stale: plan.md's Current milestone against the stage and the plan's own ticks. */
export function statusStale({ plan, stage, severity }: { plan: Page | null; stage: string | null; severity: string }) {
  if (!plan) return [];
  const cur = planCurrentFirst([plan]);
  if (!cur) return [];
  const outline = planOutline(plan);
  if (!outline.total) return [];
  const text = cur.lines.join(' ');
  // the milestone it names as being worked on: "M1 is complete. M2: … is in progress." names M2 (currentSays)
  const { said: n, done } = currentSays([plan], cur.lines);
  const hasNext = /\bnext\s*:/i.test(text);
  const line = lineOf(plan, /^#{1,6}\s+current milestone\b/i);
  const allClosed = outline.done === outline.total;
  const out: Finding[] = [];
  // (a) the build is over (stage done, or every task closed in a plan with its Finishing tasks or at Finishing) but the
  // Current milestone still points at work
  const over = stage === 'done' || (allClosed && (outline.finishing || stage === 'finishing'));
  // at done, a Current milestone that names Finishing ("M5: Finishing. M1-M4 are done …") names the work done ended
  const namesFinishing = stage === 'done' && (outline.milestones.some((m: Milestone) => m.n === n && m.finishing) || /^\s*(?:M\d{1,2}\s*[:.)—–-]*\s*)?finishing\b/i.test(cur.first.replace(/[*_]/g, '')));
  if (over && (n !== null || hasNext) && !done && !namesFinishing) {
    out.push({ path: 'plan.md', line, rule: 'status-stale', severity, message: `plan.md's Current milestone still says "${clip(cur.first, 90)}" while ${stage === 'done' ? 'the stage is done' : 'every plan task is closed'}: rewrite it to what is true now (at done: "Done <date>: see game.md's Final note")` });
    return out;
  }
  // (b) it names a milestone whose tasks are all closed while a later milestone, or the fixed Finishing, has open tasks
  if (n !== null && !done) {
    const m = outline.milestones.find((x: Milestone) => x.n === n);
    const later = outline.milestones.find((x: Milestone) => x.n > n && x.open > 0) ?? (outline.finishing && outline.finishing.open > 0 && !m?.finishing ? outline.finishing : null);
    if (m && m.open === 0 && later) {
      out.push({ path: 'plan.md', line, rule: 'status-stale', severity, message: `plan.md's Current milestone names M${n}, whose tasks are all closed, while ${later.id} has ${later.open} open: pixelriver milestone close M${n} --playable "<what the player can do now>" closes it and rewrites the Current milestone${later.id === FINISHING_ID ? ' to Finishing' : ''}` });
    }
  }
  return out;
}

/** The 1-based file line of the first line matching `re`, else undefined. */
function lineOf(page: Page, re: RegExp) {
  const i = page.text.split('\n').findIndex((l) => re.test(l));
  return i < 0 ? undefined : i + 1;
}

/** wiki.mts gitCall's shape (tests pass their own). */
type GitCall = (root: string | null, args: string[], opts?: { timeout?: number; maxBuffer?: number }) => string | null;

/**
 * Commits on HEAD after the one that added `lineText` to `file` (git pickaxe), or null when git cannot tell (no git,
 * no repository holding the project, a failed call). The calls are wiki.mts gitCall's: read-only, git found on PATH
 * outside the project, no shell, a reduced environment, no fsmonitor command, 5 s each. `call` (tests): gitCall.
 */
export function commitsSince(root: string, file: string, lineText: string, { call = gitCall }: { call?: GitCall } = {}) {
  const sha = call(root, ['log', '-1', '--format=%H', '-S', lineText, '--', file])?.trim() ?? '';
  if (!/^[0-9a-f]{7,64}$/.test(sha)) return null;
  const count = call(root, ['rev-list', '--count', `${sha}..HEAD`])?.trim() ?? '';
  return /^\d+$/.test(count) ? Number(count) : null;
}

/**
 * The milestones commit subjects close: a gate commit "M3: <title>" or "M2-M4: …" (how older builds closed
 * them), or "M3 done …" anywhere in the subject (loggedClosed's wording).
 */
export function closedBySubjects(subjects: string[]): Set<number> {
  const out = new Set<number>();
  for (const s of subjects ?? []) {
    const lead = /^\s*(M\d{1,2}(?:\s*(?:[-–—]|\bto\b|\bthrough\b|,|&|\band\b)\s*M\d{1,2})*)\s*:/.exec(String(s));
    for (const n of loggedClosed(lead ? `${lead[1]} done` : String(s))) out.add(n);
  }
  return out;
}

/**
 * The milestones the project's commit subjects close (closedBySubjects over `git log --format=%s`, newest 5000), or
 * null when git cannot tell. Read through wiki.mts gitCall, as commitsSince does (`call`, tests: gitCall).
 */
export function committedClosed(root: string, { call = gitCall }: { call?: GitCall } = {}) {
  const out = call(root, ['log', '-n', '5000', '--format=%s', '--', '.'], { maxBuffer: 16 * 1024 * 1024 });
  return out === null ? null : closedBySubjects(out.split(/\r?\n/));
}

/**
 * milestone-unclosed: closed milestones without their close. A milestone counts as closed by an "M<n> done" log line,
 * an "M<n>: …" or "M<n> done" commit subject (`subjects`, else read from git), or, at stage done, by every task being
 * closed. The last milestone of a plan with no fixed Finishing section (none named Finishing either) is that build's
 * finishing work: it ends with stage=done, not with a close.
 */
/** The lint context these rules read: the project root and wiki folder (null in tests without a project). */
type PlanCtx = { root?: string | null; wikiDir?: string | null };
/** The milestones commit subjects close, read once per lint (closedBySubjects or committedClosed), or null when git cannot tell. */
type ClosedByCommits = () => Set<number> | null;

/** One lazy read of the closing commit subjects: `subjects` (tests), else git when allowed and a root is known. */
function closedByCommits(ctx: PlanCtx, { git = true, subjects = null }: { git?: boolean; subjects?: string[] | null }): ClosedByCommits {
  let read = false;
  let commits: Set<number> | null = null;
  return () => {
    if (!read) commits = subjects ? closedBySubjects(subjects) : git && ctx.root ? committedClosed(ctx.root) : null;
    read = true;
    return commits;
  };
}

export function milestoneUnclosed(ctx: PlanCtx, { plan, log, finishing, severity, git = true, stage = null, subjects = null, closed = null }: { plan: Page | null; log: { text: string } | null; finishing: boolean; severity: string; git?: boolean; stage?: string | null; subjects?: string[] | null; closed?: ClosedByCommits | null }) {
  if (!plan) return [];
  const outline = planOutline(plan);
  const logged = loggedClosed(log?.text ?? '');
  const byCommits = closed ?? closedByCommits(ctx, { git, subjects });
  // git that cannot tell closes nothing by commit; the log line and the stage still do
  const committed = () => byCommits() ?? new Set<number>();
  const closedOne = (m: Milestone) => logged.has(m.n) || (stage === 'done' && m.open === 0) || committed().has(m.n);
  // a milestone named Finishing ends with stage=done, not with a close; so does the last one of a plan without Finishing
  const ms: Milestone[] = outline.milestones.filter((m: Milestone) => !m.finishing);
  const last = !outline.finishing && ms.length === outline.milestones.length ? ms.at(-1) : null;
  const owed = ms.filter((m) => m !== last);
  if (finishing) {
    const open = owed.filter((m) => !closedOne(m));
    if (!open.length) return [];
    return [{ path: 'log.md', rule: 'milestone-unclosed', severity, message: `${countOf(open.length, 'milestone')} never closed: ${open.map((m) => m.id).join(', ')} (no "M<n> done" line in log.md, no "M<n>: …" commit): pixelriver milestone close M<n> --playable "<what the player can do now>" for each whose tasks are closed (a range such as "M2-M4 done" in one log line counts for each)` }];
  }
  const out: Finding[] = [];
  const wikiRel = ctx.wikiDir && ctx.root ? path.relative(ctx.root, path.join(ctx.wikiDir, 'plan.md')).split(path.sep).join('/') : null;
  for (const m of owed) {
    if (m.open || closedOne(m)) continue;
    const laterTicks = outline.milestones.some((x: Milestone) => x.n > m.n && x.items.some((it) => it.ticked));
    let since: number | null = null;
    if (!laterTicks && git && wikiRel && ctx.root) {
      const last = m.items.filter((it) => it.ticked).at(-1);
      if (last) since = commitsSince(ctx.root, wikiRel, plan.text.split('\n')[last.line - 1]);
    }
    if (!laterTicks && !(since !== null && since > 1)) continue;
    out.push({
      path: 'plan.md',
      line: m.line,
      rule: 'milestone-unclosed',
      severity,
      message: `${m.id}${m.title ? ` (${clip(m.title, 60)})` : ''} has every task closed but no "${m.id} done" line in log.md, and ${laterTicks ? 'a later milestone has ticked tasks' : `${since} commits have landed since its last tick`}: pixelriver milestone close ${m.id} --playable "<what the player can do now>" (it checks for a production playtest outside a 2-hour budget, rewrites the Current milestone and logs it)`,
    });
  }
  return out;
}

/**
 * milestone-uncommitted: a milestone log.md says is done (milestone close logs it before it prints the gate commit)
 * whose commit no subject holds, where git can tell. A red gate then an ended session leaves exactly that, and
 * milestone-unclosed counts the log line as a close, so nothing else says the commit is owed. Always a warning (a
 * commit that failed for want of a git identity is skipped by rule, and says so); none at stage done, whose history
 * stays as it is.
 */
export function milestoneUncommitted(ctx: PlanCtx, { plan, log, stage = null, git = true, subjects = null, closed = null }: { plan: Page | null; log: { text: string } | null; stage?: string | null; git?: boolean; subjects?: string[] | null; closed?: ClosedByCommits | null }): Finding[] {
  if (!plan || !log || stage === 'done') return [];
  const logged = loggedClosed(log.text);
  if (!logged.size) return [];
  const ms: Milestone[] = planOutline(plan).milestones.filter((m: Milestone) => logged.has(m.n));
  if (!ms.length) return [];
  const committed = (closed ?? closedByCommits(ctx, { git, subjects }))();
  if (!committed) return [];
  const owed = ms.filter((m) => !committed.has(m.n));
  if (!owed.length) return [];
  // the commit milestone close printed: the gate where the game has scenarios, else a plain commit (the n/a path)
  const gate = !ctx.root || hasScenarios(ctx.root);
  return owed.map((m) => ({
    path: 'log.md',
    rule: 'milestone-uncommitted',
    severity: 'warning',
    message: `${m.id} closed in log.md but no ${m.id} commit: run the commit milestone close printed (${gate ? 'pixelriver scenario run --all --commit' : "git add <the game's files> && git commit"} -m "${m.id}: <player-facing outcome>")`,
  }));
}

/** Whether pixelriver/scenarios holds a scenario file, as milestone close decides between the gate and a plain commit. */
function hasScenarios(root: string) {
  try {
    return readdirSync(path.join(root, 'pixelriver', 'scenarios')).some((f) => f.endsWith('.json'));
  } catch {
    return false;
  }
}

/** review-open: findings `pixelriver review status` lists as open (kept or unverified, not fixed). */
export function reviewOpen(ctx: { root: string }, { severity, status = null }: { severity: string; status?: { open?: Array<{ id: string; round: number }> } | null }) {
  let s = status;
  if (!s) {
    try {
      s = reviewStatus({ cwd: ctx.root });
    } catch {
      return [];
    }
  }
  if (!s?.open?.length) return [];
  const ids = s.open.map((f: { id: string }) => f.id);
  const first = s.open[0];
  return [{
    path: 'tech/verification.md',
    rule: 'review-open',
    severity,
    message: `${countOf(ids.length, 'correctness-review finding')} open: ${ids.join(', ')}: fix each with a regression scenario, then pixelriver review log --round ${first.round} --fixed ${first.id} --scenario <name>; pixelriver review status lists them`,
  }];
}

/**
 * The plan rules, in the shape wiki.mts reads: `{ path, line?, rule, message, severity }` findings.
 */
export function lintRules(ctx: {
    root: string; wikiDir: string; project: Record<string, unknown> | null; finishing: boolean; now?: Date; rawStage?: unknown;
    readPage: (rel: string) => { text: string; frontmatter?: object; bodyLine?: number } | null; listPages?: () => string[];
  }) {
  const severity = ctx.finishing ? 'error' : 'warning';
  const projectStage = ctx.project?.stage;
  const stage = typeof ctx.rawStage === 'string' && ctx.rawStage ? ctx.rawStage : typeof projectStage === 'string' ? projectStage : null;
  const plan = pageOf(ctx, 'plan.md');
  const scope = pageOf(ctx, 'design/scope.md');
  const log = pageOf(ctx, 'log.md');
  // both milestone rules read the closing commit subjects: one git call between them
  const closed = closedByCommits(ctx, {});
  return [
    ...requestUnplanned({ brief: briefText(ctx.root), scope, plan, severity }),
    ...statusStale({ plan, stage, severity }),
    ...milestoneUnclosed(ctx, { plan, log, finishing: ctx.finishing, severity, stage, closed }),
    ...milestoneUncommitted(ctx, { plan, log, stage, closed }),
    ...reviewOpen(ctx, { severity }),
  ];
}
