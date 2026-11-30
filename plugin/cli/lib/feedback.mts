// `pixelriver feedback export`: an opt-in bundle of how a session went, so a feedback report takes
// minutes and is accurate instead of being reconstructed by hand. It gathers what the project already records: the
// owner's requests (pixelriver/sources/brief.md) and verdicts (pixelriver/wiki/verdicts.md, when the project has one), milestone
// progress and close dates (plan.md, log.md), gate runs with their durations (.pixelriver/scenarios/<run>/report.json), the
// spend ledger's summary (no balance is read: nothing goes over the network), learnings and the fixes tried for open
// problems (learnings.md). Everything is written as feedback.json plus a readable feedback.md, only after the leak scan
// (services/scan.mts, the exact stored key values) and the key-shape check found nothing in them; this project's folder
// and the home folder, the user's name, the machine's name and e-mail addresses are replaced first (other folders are
// kept as written), and no device or account identifier (credential names, key ids, hosts) is gathered at all. A part
// that could not be read is named under "unreadable" with the reason, apart from what the project does not record. It never sends anything anywhere: the owner reads
// the files and decides what to share.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findKeyShapes, redactKeyShapes } from './key-shapes.mts';
import { CliError } from './output.mts';
import { getVersion, toPosix } from './paths.mts';
import { computeProgress } from './progress.mts';
import { readProject } from './project.mts';
import { ensureScratch, spendSummary } from './services/ledger.mts';
import { errorMessage, isFiniteNumber, isRecord } from './guards.mts';
import { makeRedactor } from './services/redact.mts';
import { scanForSecrets } from './services/scan.mts';
import { readVerdicts } from './verdicts.mts';
import { parseLearnings, parseOpenProblems } from './wiki-learn.mts';
import { readBrief, requestBlocks } from './wiki-request.mts';
import { wikiRootFor } from './wiki.mts';

export const FEEDBACK_SCHEMA = 'pixelriver.feedback/1';
export const FEEDBACK_DIR = path.join('.pixelriver', 'feedback');
export const FEEDBACK_FILES = Object.freeze(['feedback.json', 'feedback.md']);
/** The newest gate runs kept. */
export const MAX_RUNS = 50;
const MAX_TEXT = 4000;

const clip = (s: unknown, n = MAX_TEXT) => {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function readText(file: string) {
  try {
    return readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
  } catch {
    return null;
  }
}

function readJson(file: string) {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'));
    return isRecord(v) ? v : null;
  } catch {
    return null;
  }
}

/** The owner's first request (the fenced block under `## First request`) and every later request block. */
function requests(root: string) {
  const brief = readBrief(root);
  if (brief === null) return [];
  const out = [];
  const first = /^##\s+First request\s*\n([\s\S]*?)(?=^##\s|$(?![\s\S]))/m.exec(brief.replace(/\r\n?/g, '\n'));
  if (first) {
    const fenced = /(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1/.exec(first[1]);
    const text = (fenced ? fenced[2] : first[1]).trim();
    if (text && !/^\(paste the first request here/i.test(text)) out.push({ kind: 'first', time: /\d{4}-\d{2}-\d{2}(?:[ T]\d{1,2}:\d{2})?/.exec(first[1])?.[0] ?? null, text: clip(text) });
  }
  for (const b of requestBlocks(brief)) out.push({ kind: 'later', time: b.time, text: clip(b.parts.join('\n\n')), ...(b.na ? { na: clip(b.na, 300) } : {}) });
  return out;
}

/** The owner's verdicts (verdicts.mts readVerdicts); [] without a verdicts page. */
function verdicts(root: string) {
  return readVerdicts(root).map((v) => ({ ...v, words: clip(v.words, 2000) }));
}

/** The record readers the bundle is gathered with. */
const READERS = Object.freeze({ computeProgress, spendSummary, parseOpenProblems });

/** "<what>: <why>" for a part of the bundle a read threw on. */
const unreadablePart = (what: string, err: unknown) => `${what}: ${clip(String(errorMessage(err) ?? err).replace(/\s+/g, ' '), 300)}`;

type MilestoneRow = { id: string; title?: string | null; done?: number; total?: number; closed?: boolean; closedOn?: string; playable?: string };

/** Milestones: plan progress (done of total, closed) with the day each closed (log.md "M<n> done: …"). */
function milestones(root: string, wikiRoot: string, unreadable: string[], readers: typeof READERS) {
  const closedOn = new Map<string, { on: string; playable: string }>();
  let day: string | null = null;
  for (const line of (readText(path.join(wikiRoot, 'log.md')) ?? '').split('\n')) {
    const d = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(line);
    if (d) day = d[1];
    const m = /\bM(\d{1,3}) done:\s*(.*)$/.exec(line);
    if (m && day && !closedOn.has(`M${m[1]}`)) closedOn.set(`M${m[1]}`, { on: day, playable: clip(m[2], 400) });
  }
  let list: MilestoneRow[] = [];
  try {
    const p = readers.computeProgress(root, { review: false });
    list = p.milestones.map((m) => ({ id: m.id, title: m.title ?? null, done: m.done, total: m.total, closed: m.closed === true }));
    if (p.finishing) list.push({ id: 'Finishing', title: null, done: p.finishing.done, total: p.finishing.total, closed: p.finishing.done === p.finishing.total });
  } catch (err) {
    unreadable.push(unreadablePart('plan progress (plan.md)', err));
    list = [];
  }
  for (const m of list) if (closedOn.has(m.id)) Object.assign(m, { closedOn: closedOn.get(m.id)!.on, playable: closedOn.get(m.id)!.playable });
  for (const [id, c] of closedOn) if (!list.some((m) => m.id === id)) list.push({ id, closedOn: c.on, playable: c.playable });
  // M1, M2 … in order, Finishing last
  const rank = (id: string) => (id === 'Finishing' ? Infinity : Number(/^M(\d+)/.exec(id)?.[1] ?? Infinity - 1));
  return list.sort((a, b) => rank(a.id) - rank(b.id));
}

/** A run folder name ("20261026-101500", "20261026-101500-2") as an ISO time, or null. */
function runTime(name: string) {
  const m = /^(\d{4})(\d{2})(\d{2})[-T]?(\d{2})(\d{2})(\d{2})/.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null;
}

/** The newest MAX_RUNS scenario gate runs: counts, total and per-scenario durations, failure categories (`failCategory` per result, `failedBy` per run) when recorded. */
function gateRuns(root: string) {
  const dir = path.join(root, '.pixelriver', 'scenarios');
  let names = [];
  try {
    names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'latest').map((e) => e.name).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const name of names.slice(-MAX_RUNS)) {
    const r = readJson(path.join(dir, name, 'report.json'));
    if (!r) continue;
    const results = (Array.isArray(r.results) ? r.results : []).filter(isRecord).map((x) => ({
      name: clip(x.name, 200),
      status: typeof x.status === 'string' ? x.status : null,
      durationMs: isFiniteNumber(x.durationMs) ? x.durationMs : null,
      // the cause scenario run filed a failure under (game, intended, environment: scenario-runs.mts failureCategory)
      ...(typeof (x.failCategory ?? x.category) === 'string' ? { failCategory: x.failCategory ?? x.category } : {}),
      ...(typeof x.skipCategory === 'string' ? { skipCategory: x.skipCategory } : {}),
      ...(x.status !== 'pass' && typeof x.reason === 'string' ? { reason: clip(x.reason, 300) } : {}),
    }));
    const failedBy = isRecord(r.failedBy) ? Object.fromEntries(Object.entries(r.failedBy).filter(([, v]) => Number.isInteger(v))) as Record<string, number> : null;
    const timings = isRecord(r.timings) ? Object.fromEntries(Object.entries(r.timings).filter(([, v]) => Number.isFinite(v))) as Record<string, number> : null;
    out.push({
      run: name,
      at: runTime(name),
      ok: r.ok === true,
      passed: r.passed ?? null,
      failed: r.failed ?? null,
      skipped: r.skipped ?? null,
      ...(failedBy && Object.keys(failedBy).length ? { failedBy } : {}),
      durationMs: results.reduce((n, x) => n + (x.durationMs ?? 0), 0),
      ...(timings && Object.keys(timings).length ? { timings } : {}),
      results,
    });
  }
  return out;
}

/** The spend summary per provider (the ledger only; no balance is read). Allowances are left out. */
function spend(root: string, project: ReturnType<typeof readProject>, unreadable: string[], readers: typeof READERS) {
  try {
    const s = readers.spendSummary(root, project);
    const byProvider = Object.fromEntries(Object.entries(s.byProvider).map(([id, r]) => {
      const { allowance, ...rest } = r;
      return [id, rest];
    }));
    return { byProvider, totals: s.totals };
  } catch (err) {
    unreadable.push(unreadablePart('spend (.pixelriver/spend.jsonl)', err));
    return null;
  }
}

/** Learnings and, per open problem, the fixes tried (wiki-learn.mts parseLearnings, parseOpenProblems). */
function learningsAndTried(wikiRoot: string, unreadable: string[], readers: typeof READERS) {
  const text = readText(path.join(wikiRoot, 'learnings.md'));
  if (text === null) return { learnings: [], tried: [] };
  let learnings: Array<{ title: string; area: string | null; date: string | null; symptom: string | null; cause: string | null; fix: string | null; pixelriver: boolean }> = [];
  let tried: Array<{ problem: string; tried: Array<{ idea: string; result: string; date: string | null }> }> = [];
  try {
    learnings = parseLearnings(text).map((l) => ({ title: clip(l.title, 300), area: l.area, date: l.date, symptom: l.symptom && clip(l.symptom, 1000), cause: l.cause && clip(l.cause, 1000), fix: l.fix && clip(l.fix, 1000), pixelriver: l.pixelriver === true }));
    tried = readers.parseOpenProblems(text).filter((p) => isRecord(p)).map((p) => ({ problem: clip(p.problem, 500), tried: (Array.isArray(p.tried) ? p.tried : []).filter(isRecord).map((t) => ({ idea: clip(t.idea, 500), result: clip(t.result, 500), date: t.date ?? null })) }));
  } catch (err) {
    unreadable.push(unreadablePart('learnings and tried fixes (learnings.md)', err));
  }
  return { learnings, tried };
}

/**
 * The bundle: `{ schema, exportedAt, pixelriver, project, requests, verdicts, milestones, gates, spend, learnings, tried, missing,
 * unreadable }`. `missing` names what the project does not record (no verdicts page, no gate run…), so a reader knows it
 * is absent, not empty; `unreadable` names each part a read failed on, with the reason, and such a part is never listed
 * as not recorded. Nothing here is scrubbed yet (exportFeedback does that).
 * @param root the project root
 * @param [o] `readers` replaces the record readers (tests)
 */
export async function collectFeedback(root: string, { now = new Date(), readers: over = {} }: { now?: Date; readers?: Partial<typeof READERS> } = {}) {
  const readers = { ...READERS, ...over };
  const project = readProject(root);
  const wikiRoot = wikiRootFor(root, project);
  const unreadable: string[] = [];
  const bundle = {
    schema: FEEDBACK_SCHEMA,
    exportedAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    pixelriver: getVersion(),
    project: {
      title: typeof project.title === 'string' ? project.title : null,
      mode: project.mode ?? null,
      stage: project.stage ?? null,
      created: project.created ?? null,
      madeWith: project.pixelriver_version ?? null,
      engine: project.engine ?? null,
      stack: project.stack ?? null,
      handsOff: project.handsOff === true,
      ...(isRecord(project.budget) ? { budget: { hours: project.budget.hours ?? null, startedAt: project.budget.startedAt ?? null } } : {}),
    },
    requests: requests(root),
    verdicts: verdicts(root),
    milestones: milestones(root, wikiRoot, unreadable, readers),
    gates: gateRuns(root),
    spend: spend(root, project, unreadable, readers),
    ...learningsAndTried(wikiRoot, unreadable, readers),
  };
  const failed = (what: string) => unreadable.some((u) => u.startsWith(what));
  return {
    ...bundle,
    unreadable,
    missing: [
      ...(bundle.requests.length ? [] : ['requests (pixelriver/sources/brief.md holds none)']),
      ...(bundle.verdicts.length ? [] : ['verdicts (no pixelriver/wiki/verdicts.md table rows)']),
      ...(bundle.gates.length ? [] : ['gate runs (no .pixelriver/scenarios/<run>/report.json)']),
      ...(failed('spend') || (bundle.spend && Object.keys(bundle.spend.byProvider).length) ? [] : ['spend (no .pixelriver/spend.jsonl lines)']),
      ...(failed('learnings') || bundle.tried.length ? [] : ['tried fixes (no open problem lists one)']),
    ],
  };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Account and machine names that identify nobody and are ordinary words (a container's `root` or `node`, a CI `runner`,
 * `localhost`): replacing them would rewrite "the project root" or "install node 22".
 */
const GENERIC_NAMES = new Set(['root', 'node', 'user', 'admin', 'administrator', 'ubuntu', 'debian', 'runner', 'build', 'builder', 'docker', 'vagrant', 'ec2-user', 'app', 'guest', 'jenkins', 'codespace', 'gitpod', 'vscode', 'localhost', 'default']);

/**
 * The machine-name forms replaced: the whole name, and on a dotted name (macOS `Janes-MacBook-Pro.local`, a Linux FQDN)
 * its first label too when it reads as a name (4+ characters with a dash or digit, or 8+ characters). Longest first.
 */
function hostForms(host: unknown) {
  const h = typeof host === 'string' ? host.trim() : '';
  const first = h.split('.')[0];
  const label = first !== h && first.length >= 4 && (/[-\d]/.test(first) || first.length >= 8) ? [first] : [];
  return [h, ...label].filter((w) => w.length >= 3 && !GENERIC_NAMES.has(w.toLowerCase()));
}

/**
 * A scrubber for every string of the bundle: this project's folder becomes `<project>`, the home folder `~` (not when it
 * is a filesystem root such as `/`), the user's name `<user>`, the machine's name `<host>` (and its first label),
 * e-mail addresses `[email]`; then the stored key values (`secrets`) and anything shaped like a key are replaced. Other
 * folders are kept as written. Generic account names (GENERIC_NAMES) are left alone.
 */
export function identityScrubber({ root, home = safeHome(), user = safeUser(), host = os.hostname(), secrets = [] }: { root: string; home?: string; user?: string; host?: string; secrets?: Array<{ name: string; value: string }> }): (text: string) => string {
  const forms = (p: string) => {
    if (!p) return [];
    const abs = path.resolve(p);
    // a home of `/` (or `C:\`) would turn every path separator into ~
    if (path.parse(abs).root === abs || abs.length < 4) return [];
    return [...new Set([abs, abs.replace(/\\/g, '/'), abs.replace(/\\/g, '\\\\')])].sort((a, b) => b.length - a.length);
  };
  const swaps = [...forms(root).map((f) => [f, '<project>']), ...forms(home).map((f) => [f, '~'])];
  const red = makeRedactor(secrets).redact;
  const userWords = typeof user === 'string' && user.length >= 3 && !GENERIC_NAMES.has(user.toLowerCase()) ? [[user, '<user>']] : [];
  const words = [...userWords, ...hostForms(host).map((w) => [w, '<host>'])].sort((a, b) => b[0].length - a[0].length);
  return (text) => {
    let t = String(text);
    for (const [from, to] of swaps) t = t.replace(new RegExp(escapeRe(from), 'gi'), to);
    t = t.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]');
    for (const [w, tag] of words) t = t.replace(new RegExp(`(?<![\\w-])${escapeRe(w)}(?![\\w-])`, 'gi'), tag);
    return redactKeyShapes(red(t)).text;
  };
}

function safeUser() {
  try {
    return os.userInfo().username;
  } catch {
    return '';
  }
}

/** The home folder, or '' when the OS has none for this account (os.homedir throws without a passwd entry). */
function safeHome() {
  try {
    return os.homedir();
  } catch {
    return '';
  }
}

/** A JSON value's type after mapStrings: every string, a literal one included, is any string. */
type Scrubbed<T> = T extends string ? string : T extends readonly (infer U)[] ? Scrubbed<U>[] : T extends object ? { [K in keyof T]: Scrubbed<T[K]> } : T;

/** Every string value of a JSON value through `fn` (keys are field names and ids, kept as they are). */
function mapStrings<T>(value: T, fn: (text: string) => string): Scrubbed<T> {
  if (typeof value === 'string') return fn(value) as Scrubbed<T>;
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn)) as Scrubbed<T>;
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)])) as Scrubbed<T>;
  return value as Scrubbed<T>;
}

const cell = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const sec = (ms: unknown) => (isFiniteNumber(ms) ? `${Math.round(ms / 100) / 10} s` : '-');

/** The readable summary of a bundle (already scrubbed). */
export function feedbackMarkdown(b: Awaited<ReturnType<typeof collectFeedback>> & { unreadable: string[]; missing: string[] }) {
  const lines = [`# Session feedback: ${b.project.title ?? 'untitled game'}`, '', `Exported ${b.exportedAt} by PixelRiver ${b.pixelriver} (the game was started with ${b.project.madeWith ?? 'an unknown version'}). Mode ${b.project.mode ?? '-'}, stage ${b.project.stage ?? '-'}${b.project.handsOff ? ', hands-off' : ''}.`, '', 'Nothing in this folder was sent anywhere. Read it before you share it.', ''];
  lines.push('## Requests', '');
  if (b.requests.length) for (const r of b.requests) lines.push(`- ${r.kind === 'first' ? 'First request' : 'Request'}${r.time ? ` (${r.time})` : ''}${r.na ? ` [no change: ${r.na}]` : ''}:`, '', ...r.text.split('\n').map((l) => `  > ${l}`), '');
  else lines.push('None recorded.', '');
  lines.push('## Verdicts', '');
  if (b.verdicts.length) {
    lines.push('| When | Area | Verdict | Owner\'s words |', '|---|---|---|---|');
    for (const v of b.verdicts) lines.push(`| ${cell(v.when)} | ${cell(v.area)} | ${cell(v.verdict)} | ${cell(v.words)} |`);
    lines.push('');
  } else lines.push('None recorded.', '');
  lines.push('## Milestones', '');
  for (const m of b.milestones) {
    const parts = [...(m.total !== undefined ? [`${m.done}/${m.total} tasks`] : []), ...(m.closedOn ? [`closed ${m.closedOn}`] : m.closed ? ['closed'] : [])];
    lines.push(`- ${m.id}${m.title ? ` ${m.title}` : ''}: ${parts.join(', ') || 'open'}${m.playable ? ` (${m.playable})` : ''}`);
  }
  if (b.unreadable.some((m) => m.startsWith('plan progress'))) lines.push('Plan progress could not be read (see the end).');
  else if (!b.milestones.length) lines.push('No plan milestones.');
  lines.push('', '## Gate runs', '');
  if (b.gates.length) {
    lines.push('| Run | Result | Passed | Failed | Skipped | Time |', '|---|---|---|---|---|---|');
    for (const g of b.gates) lines.push(`| ${cell(g.at ?? g.run)} | ${g.ok ? 'green' : 'not green'} | ${g.passed ?? '-'} | ${g.failed ?? '-'} | ${g.skipped ?? '-'} | ${sec(g.durationMs)} |`);
    const slow = b.gates.flatMap((g) => g.results).filter((r) => Number.isFinite(r.durationMs)).sort((x, y) => y.durationMs! - x.durationMs!).slice(0, 5);
    const causes: Record<string, number> = {};
    for (const g of b.gates) for (const [k, n] of Object.entries(g.failedBy ?? {})) causes[k] = (causes[k] ?? 0) + n;
    if (Object.keys(causes).length) lines.push('', `Failures by cause: ${Object.entries(causes).map(([k, n]) => `${k} ${n}`).join(', ')}.`);
    if (slow.length) lines.push('', `Slowest scenarios: ${slow.map((r) => `${r.name} ${sec(r.durationMs)}`).join(', ')}.`);
    lines.push('');
  } else lines.push('No gate run recorded.', '');
  lines.push('## Spend', '');
  const rows = Object.entries(b.spend?.byProvider ?? {});
  if (rows.length) {
    lines.push('| Provider | Paid calls | Credits | USD | Unpriced | Failed |', '|---|---|---|---|---|---|');
    for (const [id, r] of rows) lines.push(`| ${cell(id)} | ${r.paid} | ${r.credits !== undefined ? `${r.creditsEstimated ? '~' : ''}${r.credits}` : '-'} | ${r.usd !== undefined ? `${r.usdEstimated ? '~' : ''}$${r.usd}` : '-'} | ${r.unpriced} | ${r.failed} |`);
    lines.push('', "~ = PixelRiver's estimate from the provider card's cost note; the vendor's own figures may differ.", '');
  } else lines.push('No paid calls recorded.', '');
  lines.push('## Learnings', '');
  if (b.learnings.length) for (const l of b.learnings) lines.push(`- ${l.area && !l.title.toLowerCase().startsWith(l.area.toLowerCase()) ? `${l.area}: ` : ''}${l.title}${l.date ? ` (${l.date})` : ''}${l.pixelriver ? ' [cause in PixelRiver]' : ''}${l.fix ? `. Fix: ${cell(l.fix)}` : ''}`);
  else lines.push('None recorded.');
  lines.push('', '## Tried and did not work', '');
  if (b.tried.length) for (const p of b.tried) lines.push(`- ${p.problem}`, ...p.tried.map((t) => `  - ${t.date ? `${t.date}: ` : ''}${t.idea}: ${t.result}`));
  else lines.push('None recorded.');
  if (b.missing.length) lines.push('', '## Not recorded in this project', '', ...b.missing.map((m) => `- ${m}`));
  if (b.unreadable.length) lines.push('', '## Could not be read', '', ...b.unreadable.map((m) => `- ${m}`));
  return `${lines.join('\n')}\n`;
}

/** "20261026-101500" from a date (local time). */
function stamp(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * Collect, scrub, check and write the bundle. The files are staged under `.pixelriver/feedback/.staging-<random>/`, scanned
 * there for the exact stored key values (scanForSecrets) and key shapes, and only then written to `out` (default
 * `.pixelriver/feedback/<stamp>/`); a hit leaves nothing behind and throws `feedback-leak` naming file:offset and the
 * credential (never the value). A folder that already holds a bundle is refused (`feedback-exists`).
 * @param root the project root
 *   `unreadable`: credentials the leak scan could not read; `readers` as collectFeedback
 */
export async function exportFeedback(root: string, { out, cwd = root, now = new Date(), secrets = [], unreadable = [], scrub = {}, scan = scanForSecrets, readers }: {
  out?: string; cwd?: string; now?: Date; secrets?: Array<{ name: string; value: string }>; unreadable?: string[];
  scrub?: Partial<Parameters<typeof identityScrubber>[0]>; scan?: typeof scanForSecrets; readers?: Partial<typeof READERS>;
} = {}): Promise<{ dir: string; files: string[]; bundle: Record<string, any>; scan: { scanned: number; complete: boolean; unreadable: string[] } }> {
  const raw = await collectFeedback(root, { now, readers });
  const clean = identityScrubber({ root, secrets, ...scrub });
  const bundle = mapStrings(raw, clean);
  const texts = { 'feedback.json': `${JSON.stringify(bundle, null, 2)}\n`, 'feedback.md': feedbackMarkdown(bundle) };
  const dir = out ? path.resolve(cwd, out) : path.join(root, FEEDBACK_DIR, stamp(now));
  for (const f of FEEDBACK_FILES) {
    if (existsSync(path.join(dir, f))) {
      throw new CliError(`${toPosix(path.relative(cwd, path.join(dir, f))) || f} already exists, so the bundle was not written`, 1, { error: { code: 'feedback-exists', fix: 'pass --out <a new folder>, or move the old bundle away first' } });
    }
  }
  ensureScratch(root);
  const staging = path.join(root, FEEDBACK_DIR, `.staging-${randomBytes(6).toString('hex')}`);
  mkdirSync(staging, { recursive: true });
  try {
    for (const [f, t] of Object.entries(texts)) writeFileSync(path.join(staging, f), t);
    const res = await scan({ paths: [staging], secrets, cwd: staging });
    const shapes = Object.entries(texts).flatMap(([f, t]) => findKeyShapes(t).map((h) => ({ file: f, offset: h.index, credential: `a ${h.name}-shaped key` })));
    const hits = [...res.hits, ...shapes];
    if (hits.length) {
      const where = hits.slice(0, 5).map((h) => `${toPosix(path.basename(String(h.file)))}:${h.offset} -> ${h.credential}`).join(', ');
      throw new CliError(`the leak scan found a key in the bundle (${where}), so nothing was written`, 1, { error: { code: 'feedback-leak', hits: hits.slice(0, 20).map((h) => ({ file: path.basename(String(h.file)), offset: h.offset, credential: h.credential })), fix: 'find where that text is recorded (a request, a learning, a verdict) and replace the key there, then export again' } });
    }
    mkdirSync(dir, { recursive: true });
    const files = [];
    for (const [f, t] of Object.entries(texts)) {
      writeFileSync(path.join(dir, f), t, { flag: 'wx' });
      files.push(path.join(dir, f));
    }
    return { dir, files, bundle, scan: { scanned: res.scanned, complete: res.skipped.length === 0 && unreadable.length === 0, unreadable } };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
