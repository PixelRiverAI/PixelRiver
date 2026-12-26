// `pixelriver wiki index|lint|gate|new|log|search|tick|sync|note|request|verdict|owners|brief|learn|tried|inbox|decision|unfiled|capture|append|edits|open`
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { appendLog, buildIndexes, gateView, LOG_KINDS, lintWiki, logKindLead, newPage, newPages, projectIfAny, search, wikiRootFor } from '../wiki.mts';
import { HEADING_RE, OPEN_OK_RE, checklistItems, fenceBlanked, normalizePagePath, readWikiPage } from '../wiki.mts';
import { pageItems, pickItems } from '../wiki-records.mts';
import { claimOf, clip, planOutline } from '../progress.mts';
import { significantWords } from '../wiki-request.mts';
import { findProjectRoot, nearestProjectRoot, readProject } from '../project.mts';
import { AGENT_OUTPUT_BUDGET, CliError, count, fail, usage } from '../output.mts';
import { collectRepeated } from '../args.mts';
import { toPosix } from '../paths.mts';
import { clockLine } from '../budget.mts';
import { hooksLine, hooksStatus } from '../hooks/index.mts';
import { runAppend } from './wiki-append.mts';
import type { CommandContext, CommandResult } from './index.mts';
import type { Issue, lint } from '../wiki.mts';
import type { finalNoteReport } from '../wiki-records.mts';
import type { ownerLink } from '../home-link.mts';
import type { EditRecord, markEditsDelivered } from '../wiki-edits.mts';
import type { DamagedEdit } from '../hooks/edit-requests.mts';

/**
 * What each subcommand gets: the command's context, and the env and test doubles `pixelriver wiki note` passes on
 * (`ownerLink`: the Home link `pixelriver wiki open` prints, which would start the game's Home page;
 * `markEditsDelivered`: the store's, as `wiki edits wait` records a hand-over).
 */
type Ctx = CommandContext & {
  env?: Record<string, string | undefined>;
  deps?: NonNullable<NonNullable<Parameters<typeof finalNoteReport>[1]>['deps']> & { servicesRun?: (ctx: CommandContext) => Promise<{ text?: unknown }>; ownerLink?: typeof ownerLink; markEditsDelivered?: typeof markEditsDelivered };
};
/** A wiki the commands work in: the project root, the wiki folder and its project-relative path. */
type Wiki = { root: string; wikiRoot: string; rel: string };
/** What `pixelriver wiki lint` and `gate` print of a lint run: lint's result with the stage and budget facts it carries. */
type LintView = Omit<ReturnType<typeof lint>, 'stage' | 'notes'> & {
  notes?: Issue[];
  stage?: { stage: string; from: string; raw?: string; gate?: boolean; onboarded?: boolean };
  budget?: unknown;
};

/** The words of a thrown value. */
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
/** The code (ENOENT, EACCES, …) of a thrown value, or null. */
const errCode = (err: unknown) => (err instanceof Error && 'code' in err && typeof err.code === 'string' ? err.code : null);

/** The wiki folder for cwd, whether or not it is there: project.json paths.wiki, else <root>/pixelriver/wiki. */
function locateWiki(cwd: string): Wiki & { project: Record<string, unknown> | null; missing: boolean } {
  const root = findProjectRoot(cwd);
  // no project.json: the default wiki folder; one that is there but unreadable fails here with how to fix it
  const project = projectIfAny(root);
  const wikiRoot = wikiRootFor(root, project);
  return { root, wikiRoot, rel: toPosix(path.relative(root, wikiRoot)) || '.', project, missing: !existsSync(wikiRoot) };
}

/** The refusal for a folder with no wiki. */
const noWiki = (wikiRoot: string): never => fail(`No PixelRiver wiki at ${wikiRoot}. Run "pixelriver detect" then "pixelriver init" first.`, 1);

/** Locate the wiki for cwd: project.json paths.wiki, else <root>/pixelriver/wiki. */
export function resolveWiki(cwd: string): Wiki {
  const w = locateWiki(cwd);
  if (w.missing) noWiki(w.wikiRoot);
  return { root: w.root, wikiRoot: w.wikiRoot, rel: w.rel };
}

/**
 * The wiki the owner's edit requests are about. Their store is the game's (.pixelriver/wiki-edits/), so in a PixelRiver
 * project they work with no wiki folder too (none made yet, or deleted): Home's no-wiki screen sends the request that
 * asks for the wiki to be started, and `missing` says so. Outside a project the wiki folder must be there.
 */
function editsWiki(cwd: string): Wiki & { missing: boolean } {
  const w = locateWiki(cwd);
  if (w.missing && !w.project) noWiki(w.wikiRoot);
  return { root: w.root, wikiRoot: w.wikiRoot, rel: w.rel, missing: w.missing };
}

/** What starts a missing wiki: init fills the folder project.json names. */
const START_WIKI = "pixelriver init makes it (run it in the game's folder)";

const SUBCOMMANDS: Record<string, (ctx: Ctx) => CommandResult | Promise<CommandResult>> = {
  index: runIndex, lint: runLint, gate: runGate, new: runNew, log: runLog, search: runSearch, tick: runTick, sync: runSync, note: runNote,
  request: runRequest, verdict: runVerdict, owners: runOwners, brief: runBrief, learn: runLearn, inbox: runInbox,
  tried: runTried, decision: runDecision, unfiled: runUnfiled, capture: runCapture, append: runAppend, edits: runEdits, open: runOpen,
};

/** @param ctx */
export async function run(ctx: CommandContext) {
  const [sub, ...rest] = ctx.argv;
  const fn = typeof sub === 'string' && Object.hasOwn(SUBCOMMANDS, sub) ? SUBCOMMANDS[sub] : null;
  if (!fn) usage(`Unknown or missing wiki subcommand "${sub ?? ''}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}

function runIndex({ cwd }: Ctx) {
  const w = resolveWiki(cwd);
  const written = buildIndexes(w.wikiRoot);
  return { data: { wiki: w.rel, written }, text: written.length ? `rewrote ${count(written.length, 'index file')}: ${written.join(', ')}` : 'indexes already up to date' };
}

/**
 * One lint run of the wiki at `cwd`, and its views: `text({ rule })` is what `pixelriver wiki lint --rule <name>`
 * prints of that run, `text()` the default view. A caller that needs many views of a big wiki lints it once.
 */
export async function lintRun(cwd: string, { strict = false, finishing = false }: { strict?: boolean; finishing?: boolean } = {}) {
  const w = resolveWiki(cwd);
  const r = await lintWiki(w.wikiRoot, { strict, ...(finishing ? { finishing: true } : {}) });
  const clean = r.errors.length === 0;
  const hooks = hooksStatus(w.root); // whether the PixelRiver hooks run here, or the trust hint
  return {
    data: { wiki: w.rel, clean, ...r, hooks },
    exitCode: clean ? 0 : 1,
    text: ({ all = false, rule = null }: { all?: boolean; rule?: string | null } = {}) => formatLint(w.rel, r, hooksLine(hooks), { all, rule }),
  };
}

async function runLint({ cwd, flags }: Ctx) {
  if (flags.rule === true) usage('--rule needs a rule name (the one in [brackets] on a lint line, e.g. --rule orphan)');
  const rule = typeof flags.rule === 'string' ? flags.rule.trim().replace(/^\[|\]$/g, '') : null;
  if (rule === '') usage('--rule needs a rule name (the one in [brackets] on a lint line, e.g. --rule orphan)');
  const run = await lintRun(cwd, { strict: flags.strict === true, finishing: flags.finishing === true });
  return { data: run.data, text: run.text({ all: flags.all === true, rule }), exitCode: run.exitCode };
}

/**
 * `pixelriver wiki gate [--finishing] [--strict]`: a read-only view of lint's process rules (stage, budget pacing, critic
 * rounds, done audit), apart from wiki health. The same lint run: errors here are lint errors too.
 */
async function runGate({ cwd, flags }: Ctx) {
  const w = resolveWiki(cwd);
  const r: LintView = await lintWiki(w.wikiRoot, { strict: flags.strict === true, ...(flags.finishing === true ? { finishing: true } : {}) });
  const v = gateView(r);
  const passed = v.gate.errors.length === 0;
  const lines = [
    `${w.rel}: process gate ${passed ? 'passes' : 'BLOCKED'} — ${count(v.gate.errors.length, 'error')}, ${count(v.gate.warnings.length, 'warning')} (stage: ${r.stage?.raw || r.stage?.stage || 'building'}, ${r.stage?.from ?? 'default'})`,
  ];
  const clock = clockLine(r.budget);
  if (clock) lines.push(`budget ${clock}`);
  for (const i of v.gate.errors) lines.push(`ERROR ${i.path}${i.line ? `:${i.line}` : ''} [${i.rule}] ${i.message}`);
  for (const i of v.gate.warnings) lines.push(`warn  ${i.path}${i.line ? `:${i.line}` : ''} [${i.rule}] ${i.message}`);
  const h = v.health;
  lines.push(`wiki health: ${count(h.errors.length, 'error')}, ${count(h.warnings.length, 'warning')}${h.errors.length + h.warnings.length ? ': "pixelriver wiki lint" lists them' : ''}`);
  return {
    data: { wiki: w.rel, passed, stage: r.stage, gate: v.gate, health: { errors: h.errors.length, warnings: h.warnings.length }, budget: r.budget },
    text: lines.join('\n'),
    exitCode: passed ? 0 : 1,
  };
}

/** A lint finding as the text shows it. */
type LintIssue = { path: string; line?: number; rule: string; message: string };
/** The issues of one rule the default lint view shows before it turns to the other rules (then more of each in turn). */
const LINT_PER_RULE = 3;
/** "… N more [rule]" lines the default view prints per severity; the other rules share one line. */
const LINT_MORE_LINES = 12;
/** Room the default and --rule views keep for their "… more" lines under AGENT_OUTPUT_BUDGET. */
const LINT_RESERVE = 5000;

const issueLine = (label: string, i: LintIssue) => `${label} ${i.path}${i.line ? `:${i.line}` : ''} [${i.rule}] ${i.message}`;

/**
 * The issues the default view shows of one severity, grouped by rule: up to LINT_PER_RULE of each rule in the order the
 * rules first appear, then one more of each in turn, until `most` are shown or the text would pass `room.left`
 * characters. One rule repeated hundreds of times (orphan) so never hides the others. Each rule with issues left out
 * gets a line naming `pixelriver wiki lint --rule <name>`, which prints that rule alone.
 */
function byRuleLines(label: string, issues: LintIssue[], most: number, room: { left: number }): string[] {
  const groups = new Map<string, LintIssue[]>();
  for (const i of issues) groups.set(i.rule, [...(groups.get(i.rule) ?? []), i]);
  const taken = new Map<string, number>();
  let total = 0;
  const take = (rule: string, list: LintIssue[]) => {
    const n = taken.get(rule) ?? 0;
    if (n >= list.length || total >= most) return false;
    const size = issueLine(label, list[n]).length + 1;
    if (size > room.left) return false;
    room.left -= size;
    taken.set(rule, n + 1);
    total += 1;
    return true;
  };
  for (const [rule, list] of groups) while ((taken.get(rule) ?? 0) < LINT_PER_RULE && take(rule, list));
  for (let more = true; more;) {
    more = false;
    for (const [rule, list] of groups) if (take(rule, list)) more = true;
  }
  const lines: string[] = [];
  for (const [rule, list] of groups) for (const i of list.slice(0, taken.get(rule) ?? 0)) lines.push(issueLine(label, i));
  const left = [...groups].map(([rule, list]) => ({ rule, n: list.length - (taken.get(rule) ?? 0) })).filter((g) => g.n > 0);
  for (const g of left.slice(0, LINT_MORE_LINES)) lines.push(`${label} … ${g.n} more [${g.rule}]: pixelriver wiki lint --rule ${g.rule}`);
  const rest = left.slice(LINT_MORE_LINES);
  if (rest.length) {
    const names = rest.slice(0, 30).map((g) => `${g.rule} (${g.n})`).join(', ');
    lines.push(`${label} … ${rest.reduce((n, g) => n + g.n, 0)} more in ${count(rest.length, 'other rule')}: ${names}${rest.length > 30 ? ', …' : ''}; pixelriver wiki lint --rule <name> prints one`);
  }
  return lines;
}

/**
 * The text of `pixelriver wiki lint`: the counts first ("pixelriver/wiki: 0 errors, 39 warnings"; "clean" only when
 * both are 0), the stats, the stage, then the issues. A long list is cut by rule (byRuleLines) and says how many of
 * each rule are left and the `--rule <name>` command that prints them; `rule` shows that rule's issues alone, as many
 * as fit in AGENT_OUTPUT_BUDGET; `all` prints every one (for a person: it can pass what an agent's tool shows).
 */
function formatLint(rel: string, r: LintView, hooks: string | null = null, { all = false, rule = null }: { all?: boolean; rule?: string | null } = {}) {
  const s = r.stats;
  const lines = [
    `${rel}: ${r.errors.length + r.warnings.length === 0 ? 'clean' : `${count(r.errors.length, 'error')}, ${count(r.warnings.length, 'warning')}`}`,
    `${count(s.pages, 'page')} · ${count(s.drafts, 'draft')} · ${count(s.openQuestions, 'open question')} · ${count(s.todos, 'unfilled marker')}`,
    r.stage?.stage === 'finishing'
      ? `stage: ${r.stage.raw || 'finishing'} (${r.stage.from}): the done-gate rules are errors (evidence, critic log, signature hook, target match, done audit); records about the build stay warnings`
      : r.stage?.raw === 'interviewing'
        ? `stage: interviewing, the design round (${r.stage.from}); the build's rules apply as the wiki fills, and at Finishing run "pixelriver project set stage=finishing" (or pixelriver wiki lint --finishing) so the done-gate rules become errors`
        : `stage: building (${r.stage?.from ?? 'default'}); at Finishing run "pixelriver project set stage=finishing" (or pixelriver wiki lint --finishing) so the done-gate rules become errors`,
  ];
  if (r.stage?.onboarded) lines.push('onboarded project (pixelriver init --mode existing): the critic, design-depth and checklist rules are warnings; asset pages, evidence and the done audit are not');
  const clock = clockLine(r.budget);
  if (clock) lines.push(`budget ${clock}`);
  if (hooks) lines.push(hooks);
  // the owner's unfiled words come first: a long list never hides them behind the cut
  const ownerFirst = (issues: LintIssue[]) => [...issues.filter((i) => i.rule === 'decision-unfiled'), ...issues.filter((i) => i.rule !== 'decision-unfiled')];
  const severities: Array<[string, LintIssue[], number]> = [['ERROR', r.errors, 50], ['warn ', r.warnings, 30], ['note ', r.notes ?? [], 10]];
  if (all) {
    for (const [label, list] of severities) for (const i of ownerFirst(list)) if (rule === null || i.rule === rule) lines.push(issueLine(label, i));
    return lines.join('\n');
  }
  const room = { left: AGENT_OUTPUT_BUDGET - lines.join('\n').length - LINT_RESERVE };
  if (rule !== null) {
    const of = (list: LintIssue[]) => list.filter((i) => i.rule === rule);
    const found = severities.map(([label, list]) => [label, of(list)] as const);
    const total = found.reduce((n, [, list]) => n + list.length, 0);
    if (!total) {
      const rules = new Map<string, number>();
      for (const [, list] of severities) for (const i of list) rules.set(i.rule, (rules.get(i.rule) ?? 0) + 1);
      const named = [...rules].slice(0, 40).map(([name, n]) => `${name} (${n})`).join(', ');
      lines.push(`no [${rule}] issue here${rules.size ? `; the rules with issues: ${named}${rules.size > 40 ? ', …' : ''}` : ''}`);
      return lines.join('\n');
    }
    lines.push(`[${rule}] only: ${count(total, 'issue')} (pixelriver wiki lint for every rule)`);
    for (const [label, list] of found) {
      let shown = 0;
      for (const i of list) {
        const line = issueLine(label, i);
        if (line.length + 1 > room.left) break;
        room.left -= line.length + 1;
        lines.push(line);
        shown += 1;
      }
      if (shown < list.length) lines.push(`${label} … ${list.length - shown} more [${rule}] (the text stops near ${AGENT_OUTPUT_BUDGET} characters): fix these, then run it again`);
    }
    return lines.join('\n');
  }
  for (const [label, list, most] of severities) {
    const drafts = label === 'warn ' ? list.filter((i) => i.rule === 'draft') : [];
    if (drafts.length <= LINT_PER_RULE) {
      lines.push(...byRuleLines(label, ownerFirst(list), most, room));
      continue;
    }
    const examples = drafts.slice(0, LINT_PER_RULE).map((i) => i.path).join(', ');
    const summary = `warn  [draft] ${drafts.length} drafts including ${examples}. Confirm the content, then set status to stable. See pixelriver wiki lint --rule draft.`;
    if (summary.length + 1 > room.left) {
      lines.push(...byRuleLines(label, ownerFirst(list), most, room));
      continue;
    }
    room.left -= summary.length + 1;
    lines.push(...byRuleLines(label, ownerFirst(list.filter((i) => i.rule !== 'draft')), most - 1, room), summary);
  }
  return lines.join('\n');
}

async function runBatch({ cwd, argv, flags }: Ctx) {
  if (argv.length || ['type', 'title', 'description'].some((k) => flags[k] !== undefined)) {
    usage('pixelriver wiki new --batch <file.json> takes no page path, --type, --title or --description (they go in the file)');
  }
  const file = path.resolve(cwd, String(flags.batch));
  let specs;
  try {
    specs = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    fail(`could not read the batch ${toPosix(path.relative(cwd, file)) || file}: ${errCode(err) === 'ENOENT' ? 'no such file' : errText(err)}`, 2);
  }
  const w = resolveWiki(cwd);
  let created: string[];
  try {
    created = newPages(w.wikiRoot, specs, { baseDir: path.dirname(file) });
  } catch (err) {
    if (err instanceof CliError) throw err;
    fail(`nothing was created: ${errText(err)}`, 2);
  }
  buildIndexes(w.wikiRoot);
  const warnings = await assetWarnings(w, created);
  // newPages returns the paths in the order of the pages, given as an array or as { "pages": [...] }
  const list: Array<{ type?: string; title?: string; description?: string }> = Array.isArray(specs) ? specs : specs.pages;
  const echoes = await decisionEchoesOf(w, list.map((s, i) => ({ path: created[i], type: s.type, title: s.title, description: s.description })));
  return {
    data: { wiki: w.rel, created, files: created.map((p) => `${w.rel}/${p}`), ...(warnings.length ? { warnings } : {}), ...(echoes.data.length ? { mayStillSay: echoes.data } : {}) },
    text: `created ${count(created.length, 'page')} with the real time in generated.at (indexes updated):\n${created.map((p) => `  ${w.rel}/${p}`).join('\n')}\nfill any TODO(pixelriver) markers, set status: stable when done, then "pixelriver wiki log"${warnings.map((x) => `\nwarning: ${x}`).join('')}${echoes.text}`,
  };
}

/**
 * The warnings a new asset page gets: a page `pixelriver wiki sync` keeps already lists files of the same family.
 * Never fails the command.
 */
async function assetWarnings(w: Wiki, rels: string | string[]) {
  try {
    const { assetNewWarnings } = await import('../wiki-records.mts');
    return assetNewWarnings(w.root, w.wikiRoot, rels);
  } catch {
    return [];
  }
}

async function runNew(ctx: Ctx) {
  const { cwd, argv, flags } = ctx;
  if (flags.batch !== undefined) {
    if (typeof flags.batch !== 'string') usage('--batch needs a JSON file: [{ "path", "type", "title", "description", "body" or "bodyFile" }, …] ("bodyFile": a markdown file, relative to the JSON file)');
    return runBatch(ctx);
  }
  const target = argv[0];
  if (!target) usage('Usage: pixelriver wiki new <path> --type T --title T [--description D]  |  pixelriver wiki new --batch <pages.json> (each page: path, type, title, description, and body or bodyFile)');
  const str = (k: string) => { const v = flags[k]; return typeof v === 'string' ? v : v === true ? usage(`--${k} needs a value`) : undefined; };
  const w = resolveWiki(cwd);
  let rel: string;
  try {
    rel = newPage(w.wikiRoot, target, { type: str('type'), title: str('title'), description: str('description') });
  } catch (err) {
    if (err instanceof CliError) throw err;
    fail(errText(err), /required|reserved|inside the wiki|empty/.test(errText(err)) ? 2 : 1);
  }
  buildIndexes(w.wikiRoot);
  const warnings = await assetWarnings(w, rel);
  const echoes = await decisionEchoesOf(w, [{ path: rel, type: str('type'), title: str('title'), description: str('description') }]);
  return {
    data: { wiki: w.rel, path: rel, file: `${w.rel}/${rel}`, ...(warnings.length ? { warnings } : {}), ...(echoes.data.length ? { mayStillSay: echoes.data } : {}) },
    text: `created ${w.rel}/${rel} (indexes updated); fill its TODO(pixelriver) markers, then "pixelriver wiki log"${warnings.map((x) => `\nwarning: ${x}`).join('')}${echoes.text}`,
  };
}

function runLog({ cwd, argv, flags }: Ctx) {
  const text = argv.join(' ').trim();
  if (!text) usage('Usage: pixelriver wiki log <text> [--kind Update|Creation|Decision|Lint|Session|Deprecation|Initialization]');
  // no --kind: a text that opens with a kind ("Decision: …", "Lint: …") is that kind, and the word is not repeated
  // (never Initialization: that kind is PixelRiver's own init line)
  const lead = logKindLead(text);
  if (flags.kind === true) usage(`--kind needs a value: one of ${LOG_KINDS.join(', ')}`);
  const kind = typeof flags.kind === 'string' ? flags.kind : lead && lead !== 'Initialization' ? lead : 'Update';
  if (!LOG_KINDS.some((k) => k.toLowerCase() === kind.toLowerCase())) usage(`--kind must be one of: ${LOG_KINDS.join(', ')}`);
  if (flags.date === true) usage('--date needs a value (YYYY-MM-DD)');
  const date = typeof flags.date === 'string' ? flags.date : undefined;
  // a real calendar day: 2026-13-45 is refused, not rolled over
  if (date !== undefined && !isCalendarDay(date)) usage('--date must be a real day as YYYY-MM-DD');
  if (/Scaffolded the PixelRiver wiki/i.test(text)) usage('that log line is written by PixelRiver itself (pixelriver init), not by pixelriver wiki log');
  const w = resolveWiki(cwd);
  const r = appendLog(w.wikiRoot, text, { kind, date });
  return { data: { wiki: w.rel, ...r }, text: `${w.rel}/log.md ## ${r.date}: ${r.entry}` };
}

/** Is `s` a YYYY-MM-DD that names a real calendar day? */
export function isCalendarDay(s: unknown) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Flags of `pixelriver wiki tick` (besides the global --json and --cwd). */
const TICK_VALUES = new Set(['note', 'gap', 'na', 'covers', 'cwd']);
const TICK_BOOLEANS = new Set(['json', 'all-open', 'help']);

/**
 * `pixelriver wiki tick <page> [<item>…] [--evidence <ref…>] [--note "<what it shows>"] [--covers <files>] [--gap "<reason>"] [--na "<why>"] [--all-open]`,
 * read from the raw argv: --evidence takes every value up to the next flag.
 * @param raw everything after `pixelriver`
 */
export function parseTickArgs(raw: string[]) {
  // the command words are the first two tokens that are neither a flag nor a flag's value: flags may stand before
  // "wiki" or between it and "tick" (--json, --cwd <dir>), and a --cwd folder may itself be named wiki or tick
  const words = [];
  const early = [];
  let at = 0;
  while (at < raw.length && words.length < 2) {
    const t = raw[at];
    if (t === '--') break;
    if (/^--[^-]/.test(t)) {
      const name = t.slice(2);
      const takesNext = !t.includes('=') && !TICK_BOOLEANS.has(name) && name !== 'version' && at + 1 < raw.length && !/^--/.test(raw[at + 1]);
      early.push(...raw.slice(at, at + (takesNext ? 2 : 1)));
      at += takesNext ? 2 : 1;
    } else if (/^-[A-Za-z]$/.test(t)) {
      at += 1;
    } else {
      words.push(t);
      at += 1;
    }
  }
  const found = words[0] === 'wiki' && words[1] === 'tick';
  // the flags given before "tick" count like the ones after it; they go before a "--" that ends the flags
  const rest = found ? raw.slice(at) : [];
  const end = rest.indexOf('--');
  const toks = !found ? [] : end < 0 ? [...rest, ...early] : [...rest.slice(0, end), ...early, ...rest.slice(end)];
  const positionals = [];
  const evidence = [];
  const flags: { note?: string; gap?: string; na?: string; covers?: string; cwd?: string; json?: true; 'all-open'?: true; help?: true } = {};
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t === '--') {
      positionals.push(...toks.slice(i + 1));
      break;
    }
    if (!/^--[^-]/.test(t)) {
      positionals.push(t);
      continue;
    }
    const eq = t.indexOf('=');
    const name = t.slice(2, eq < 0 ? undefined : eq);
    if (name === 'evidence') {
      if (eq >= 0) evidence.push(t.slice(eq + 1));
      while (i + 1 < toks.length && !/^--[^-]/.test(toks[i + 1])) evidence.push(toks[++i]);
      continue;
    }
    if (name === 'json' || name === 'all-open' || name === 'help') {
      flags[name] = true;
      continue;
    }
    if (!TICK_VALUES.has(name)) usage(`pixelriver wiki tick does not take --${name.slice(0, 40)} (it takes --evidence, --note, --covers, --gap, --na, --all-open and --json)`);
    const value = eq >= 0 ? t.slice(eq + 1) : toks[++i];
    if (value === undefined || /^--[^-]/.test(value)) usage(`--${name} needs a value`);
    if (name === 'note' || name === 'gap' || name === 'na' || name === 'covers' || name === 'cwd') flags[name] = value;
  }
  return { page: positionals[0], items: positionals.slice(1), evidence, flags };
}

/**
 * A --note that admits part of the task is missing: "not built", "without", "only one", "unverified", "no <thing>". Sound's
 * prescribed "quality unverified by ear" (rung 4) is no gap.
 */
const GAP_NOTE_RE = /\b(?:not (?:built|done|implemented|wired|working|added|made|verified|tested|checked)|without (?!(?:any\s+)?(?:errors?|lag|crash(?:es)?|stutters?|drops?|issues?|problems?|warnings?)\b)|only one|unverified(?!\s+by\s+ear)|missing|stubbed|placeholder|skipped|left out)\b|\bno\s+(?!(?:console\s+|page\s+|js\s+|runtime\s+|new\s+)?(?:errors?|warnings?|crash(?:es)?|regressions?|failures?|leaks?|soft-?locks?|stutters?|drops?|issues?|problems?|exceptions?|overlap|clipping|flicker(?:ing)?|lag|keys?|secrets?)\b)/i;

/**
 * The words of a --note that admit a gap in the task it ticks: a gap phrase, or a negation of a word from the task's
 * title ("no per-block intensity layers" on "Music … (intensity per block)"). Null when it admits none.
 */
export function noteGap(note: unknown, claim: string) {
  const text = String(note ?? '');
  const m = GAP_NOTE_RE.exec(text);
  if (m) return text.slice(m.index, m.index + 40).split(/[;,.)]/)[0].trim();
  const title = significantWords(claimOf(claim));
  for (const n of text.matchAll(/\b(?:no|not|never|lacks?|lacking)\s+((?:[\w-]+\s+){0,3}[\w-]+)/gi)) {
    if ([...significantWords(n[1])].some((w) => title.has(w))) return n[0].trim();
  }
  return null;
}

const normHead = (s: string) => String(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The polish/juice.md sections a plan task's claim (not its accept or evidence) points at: the one named by a
 * "juice.md#anchor" or right after "juice.md" ("(/polish/juice.md Game feel)"), else every heading the claim names,
 * longest first, a shorter heading inside a longer one's words not counted again.
 */
export function polishSections(claim: string, heads: string[]) {
  const byLength = [...heads].sort((a, b) => normHead(b).length - normHead(a).length);
  const slug = (h: string) => normHead(h).replace(/ /g, '-');
  const anchor = /juice\.md#([\w-]+)/i.exec(claim);
  if (anchor) {
    const hit = byLength.find((h) => slug(h) === anchor[1].toLowerCase());
    if (hit) return [hit];
  }
  const after = /juice\.md\b([^()\]—–;,]*)/i.exec(claim);
  if (after) {
    const tail = ` ${normHead(after[1])} `;
    const hit = byLength.find((h) => tail.startsWith(` ${normHead(h)} `));
    if (hit) return [hit];
  }
  let said = ` ${normHead(claim)} `;
  const out = [];
  for (const h of byLength) {
    const words = ` ${normHead(h)} `;
    if (!said.includes(words)) continue;
    out.push(h);
    said = said.replace(words, ' | ');
  }
  return out;
}

/**
 * Refuse to tick a plan task that points at a polish/juice.md section ("Audio pass (/polish/juice.md Audio)") while that
 * section still has open items. Only the task's claim counts (polishSections): an accept that mentions "the audio
 * thump" does not point at ## Audio. A roll-up task that names the polish plan but no section passes.
 * @returns the refusal
 */
export function polishRefusal(wikiRoot: string, chosen: ReadonlyArray<{ text: string }>): string | null {
  const tasks = chosen.filter((it) => /\bjuice\.md\b|\bpolish plan\b/i.test(claimOf(it.text)));
  if (!tasks.length) return null;
  const juice = readWikiPage(wikiRoot, 'polish/juice.md');
  if (!juice || juice.error) return null;
  const heads = [...new Set(fenceBlanked(juice.text).map((l) => HEADING_RE.exec(l)).filter((h): h is RegExpExecArray => h !== null && h[1].length >= 2).map((h) => h[2].replace(/[*_`]/g, '').trim()))].filter((h) => !/^(?:critic pass|round\s+\d+|open questions)\b/i.test(h));
  for (const it of tasks) {
    for (const h of polishSections(claimOf(it.text), heads)) {
      const esc = h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const open = checklistItems(juice, new RegExp(`^${esc}\\s*$`, 'i')).filter((x) => !x.ticked && !OPEN_OK_RE.test(x.text));
      if (!open.length) continue;
      return `nothing was ticked: plan.md task "${clip(claimOf(it.text), 70)}" points at polish/juice.md ## ${h}, which has ${count(open.length, 'open item')} (first: "${clip(open[0].text, 70)}", line ${open[0].line}): tick those first (pixelriver wiki tick polish/juice.md "<item>" --evidence <ref…>) or record them as left open (--gap "<reason>"), then tick the plan task`;
    }
  }
  return null;
}

/**
 * Refuse to tick the plan's done audit task with evidence while the project's stage is not finishing or done: the done
 * audit is Finishing 7, and one run before then judged a game still being built.
 * @returns the refusal
 */
export function auditTaskRefusal(projectRoot: string, chosen: ReadonlyArray<{ text: string }>): string | null {
  const task = chosen.find((it) => /\bdone[- ]audit\b/i.test(claimOf(it.text)));
  if (!task) return null;
  let stage: unknown = null;
  try {
    stage = readProject(projectRoot).stage;
  } catch {
    return null; // no readable project: no stage to hold the task to
  }
  if (stage === 'finishing' || stage === 'done') return null;
  return `nothing was ticked: plan.md task "${clip(claimOf(task.text), 70)}" is the done audit, and the stage is ${typeof stage === 'string' && stage ? stage : 'unset'}: the done audit is Finishing 7 and starts once the stage is finishing (pixelriver project set stage=finishing). Run the audit then, and tick this task with its record`;
}

/** "plan: 14/26 done; M3: 2 open, next: <task>". */
export function tickProgress(outline: ReturnType<typeof planOutline>) {
  const c = outline.current;
  return `plan: ${outline.done}/${outline.total} done; ${c ? `${c.id}: ${c.open} open, next: ${clip(outline.next ?? '', 90)}` : 'every plan task is closed'}`;
}

/** The items a tick names, read before it writes (null when the page or a selector is not there: tickItems says why). */
function chosenItems(wikiRoot: string, page: string, a: ReturnType<typeof parseTickArgs>) {
  try {
    const p = readWikiPage(wikiRoot, normalizePagePath(page));
    if (!p) return null;
    const items = pageItems(p.text);
    return a.flags['all-open'] ? items.filter((it) => !it.ticked && !OPEN_OK_RE.test(it.text)) : pickItems(items, a.items);
  } catch {
    return null;
  }
}

async function runTick({ cwd, rawArgv, argv }: Ctx) {
  const a = parseTickArgs(rawArgv ?? ['wiki', 'tick', ...argv]);
  if (!a.page) usage('Usage: pixelriver wiki tick <page> [<item text | #n | #n-m>…] (--evidence <scenario:<name> | capture:<name> | path | value>… [--note "<what it shows>"] | --gap "<reason>" [--all-open] | --na "<why it does not apply>")');
  const na = a.flags.na;
  if (na !== undefined && (a.evidence.length || a.flags.gap !== undefined || a.flags['all-open'])) usage('--na marks the items as not applying to this game, --evidence ticks them and --gap (or --all-open) records them as known gaps: give one of them');
  if (na !== undefined && (a.flags.note !== undefined || a.flags.covers !== undefined)) usage('--note and --covers go with --evidence, not --na');
  const w = resolveWiki(cwd);
  let rel = null;
  try {
    rel = normalizePagePath(a.page);
  } catch {
    rel = null; // tickItems gives the usage error
  }
  const writing = a.items.length > 0 || a.flags['all-open'] === true || na !== undefined;
  // a tick with no items only lists them: it writes nothing
  const chosen = writing ? chosenItems(w.wikiRoot, a.page, a) : null;
  const isPlan = rel === 'plan.md';
  // every refused tick ("nothing was ticked: …") is a signal the next M gate commit prints
  const refused = async () => {
    try {
      const { recordGateSignal } = await import('../gate-commit.mts');
      const task = (chosen ?? []).map((it) => clip(claimOf(it.claim ?? it.text), 120)).join('; ') || a.items.join('; ') || null;
      recordGateSignal(w.root, 'tick-refused', { page: rel ?? a.page, task });
    } catch {
      // the signal is lost, the refusal still prints
    }
  };
  if (isPlan && chosen && a.evidence.length) {
    const refusal = auditTaskRefusal(w.root, chosen) ?? polishRefusal(w.wikiRoot, chosen);
    if (refusal) {
      await refused();
      fail(refusal, 1);
    }
  }
  const before = isPlan && writing ? planOutline(readWikiPage(w.wikiRoot, 'plan.md')) : null;
  const { tickItems } = await import('../wiki-records.mts');
  let r;
  try {
    r = tickItems(w.root, w.wikiRoot, a.page, { items: a.items, evidence: a.evidence, note: a.flags.note, gap: a.flags.gap, na, allOpen: a.flags['all-open'] === true, covers: a.flags.covers ?? [] });
  } catch (err) {
    if (err instanceof CliError && err.code === 1 && /^nothing was ticked\b/.test(err.message)) await refused();
    throw err;
  }
  const where = `${w.rel}/${r.page}`;
  if (!writing) {
    const lines = [`${where}: ${count(r.items.length, 'checklist item')}`];
    for (const it of r.items) lines.push(`  #${it.n} [${it.ticked ? 'x' : it.mark === ' ' ? ' ' : it.mark}] ${it.text.slice(0, 140)}`);
    return { data: { wiki: w.rel, page: r.page, items: r.items.map(({ n, ticked, mark, claim, text, index }) => ({ n, ticked, mark, claim, text, line: index + 1 })) }, text: lines.join('\n') };
  }
  const what = a.evidence.length ? 'ticked with evidence' : na !== undefined ? 'marked n/a (not applying to this game)' : 'recorded as left open';
  const lines = r.changed.length
    ? [`${where}: ${count(r.changed.length, 'item')} ${what}:`, ...r.changed.map((c) => `  #${c.n} (line ${c.line}): ${c.after.trim().slice(0, 200)}`)]
    : [`${where}: nothing to change (${a.items?.length === 1 ? 'the item already says' : 'the items already say'} that)`];
  const warnings = [];
  if (a.evidence.length && typeof a.flags.note === 'string' && r.changed.length) {
    for (const it of chosen ?? []) {
      const gap = noteGap(a.flags.note, it.claim);
      if (gap) warnings.push(`the note says "${gap}" about "${clip(claimOf(it.claim), 70)}": a tick claims the whole task; if part of it is missing, record that instead (pixelriver wiki tick ${r.page} "<item>" --gap "<what is missing>"), or change the task with the user's agreement`);
    }
  }
  let progress = null;
  if (before && r.changed.length) {
    const after = planOutline(readWikiPage(w.wikiRoot, 'plan.md'));
    const emptied: string[] = [];
    progress = { plan: { done: after.done, total: after.total }, current: after.current, next: after.next, emptied };
    lines.push(tickProgress(after));
    for (const m of [...before.milestones, ...(before.finishing ? [before.finishing] : [])]) {
      const now = m.id === 'Finishing' ? after.finishing : after.milestones.find((x: { id: string }) => x.id === m.id);
      if (!m.open || !now || now.open) continue;
      emptied.push(m.id);
      lines.push(m.id === 'Finishing'
        ? 'Finishing\'s tasks are all ticked: the done audit\'s Result, stage=done and the final note decide done (pixelriver status --line for the owner)'
        : `${m.id}'s tasks are all ticked: close it now and tell the user (pixelriver milestone close ${m.id} --playable "<what the player can do now>")`);
    }
  }
  for (const x of warnings) lines.push(`warning: ${x}`);
  for (const n of r.notes ?? []) lines.push(`note: ${n}`);
  return { data: { wiki: w.rel, page: r.page, changed: r.changed, ...(warnings.length ? { warnings } : {}), ...(r.notes?.length ? { notes: r.notes } : {}), ...(progress ? { progress } : {}) }, text: lines.join('\n') };
}

/**
 * `pixelriver wiki request ["<the request, word for word>"] [--at "<time>"] (--task "<task> — accept: <observable>"
 * [--milestone M<n>] [--asked "<Asked-for line>"] | --na "<why>" | --tune "<what> <old> → <new>")`.
 */
async function runRequest({ cwd, argv, flags }: Ctx) {
  const str = (k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]).trim());
  const verbatim = argv.join(' ').trim();
  const at = str('at');
  const task = str('task');
  const na = str('na');
  const tune = str('tune');
  const milestone = str('milestone');
  if (na === '') usage('--na needs why the message asks for no change: --na "<why>"');
  if (tune === '') usage('--tune needs what changed: --tune "<what> <old> → <new>"');
  if (!verbatim && !at) usage('Usage: pixelriver wiki request "<the request, word for word>" | --at "<time of its brief.md block>" (--task "<task> — accept: <in-game observable>" [--milestone M<n>] [--asked "<Asked-for line>"] | --na "<why it asks for no change>" | --tune "<what> <old> → <new>")');
  if (verbatim && at) usage('give the request\'s words or --at (the time of a block already in brief.md), not both');
  if ([task, na, tune].filter((v) => v !== undefined).length > 1) usage('--task plans the request, --na says it asks for no change, --tune says only a value changed: give one of them');
  if (na === undefined && tune === undefined && !task) usage('--task "<task> — accept: <in-game observable>" is what the request becomes in plan.md (or --na "<why>" for a message that asks for no change, --tune "<what> <old> → <new>" when only a value changed)');
  if (task !== undefined && !/\baccept\s*:\s*\S/i.test(task)) usage('--task needs a measurable accept: "<task> — accept: <what a player sees or a number>" (a look request: a pixelriver compare axis with numbers)');
  if (milestone !== undefined && !/^m?\d{1,2}$/i.test(milestone)) usage('--milestone takes M<n> (e.g. M4)');
  const w = resolveWiki(cwd);
  const { normText, planRequest } = await import('../wiki-request.mts');
  let project = null;
  try {
    project = readProject(w.root);
  } catch {
    project = null;
  }
  let r: ReturnType<typeof planRequest>;
  try {
    r = planRequest(w.root, w.wikiRoot, { verbatim: verbatim || null, at: at ?? null, task: task ?? null, milestone: milestone ?? null, asked: str('asked') ?? null, na: na ?? null, tune: tune ?? null, stage: project?.stage ?? null });
  } catch (err) {
    if (err instanceof CliError) throw err;
    fail(errText(err), 1);
  }
  const near = 'nearest' in r && r.nearest ? r.nearest : null;
  const lines = [`pixelriver/sources/brief.md: ${near ? `nothing is at "${near.at}", so this is the nearest request (${count(near.minutes, 'minute')} away), ` : r.recorded ? 'recorded ' : 'found '}"${r.heading}"${near ? `: "${near.words}"` : ''}${r.redacted ? ` (${count(r.redacted, 'value')} that looked like a key replaced with [redacted…])` : ''}`];
  if ('na' in r) {
    lines.push(r.na.written ? `marked it "n/a: ${na}" (it asks for no change)` : 'it already says n/a: nothing changed');
    return { data: r, text: lines.join('\n') };
  }
  if ('tune' in r) {
    const was = r.tune.recorded;
    // a second tune with another value is named, never refused quietly
    lines.push(r.tune.written
      ? `marked it "tune: ${tune}" (a value changed: no plan task; its feel row and the commit record it)`
      : was === null ? 'it already says tune: nothing changed'
        : `it already says "tune: ${was}": nothing changed${tune !== undefined && normText(tune) !== normText(was) ?` (one tune line per request; "${tune}" was not written)` : ''}`);
    return { data: r, text: lines.join('\n') };
  }
  lines.push(`${w.rel}/design/scope.md:${r.asked.line} Asked for${r.asked.added ? '' : ' (already there)'}: ${r.asked.text}`);
  lines.push(`${w.rel}/plan.md:${r.task.line} ${r.task.milestone}${r.task.created ? ' (new milestone)' : ''}${r.task.added ? '' : ' (already there)'}: ${r.task.text.replace(/^-\s+/, '')}`);
  if (r.logged) lines.push(`${w.rel}/log.md: ${r.logged}`);
  lines.push(`tell the owner in one line: "Planned: ${clip(claimOf(task), 90)} (${r.task.milestone})." and mirror it into your task list (pixelriver status --tasklist --json)`);
  // a new level, area, boss, screen, effect or feature: its scoped expert pass (scene-pass.mts)
  const pointer = (await import('../scene-pass.mts')).scenePointer(`${verbatim} ${claimOf(task)}`, { milestone: /^M\d/.test(r.task.milestone) ? r.task.milestone : null, root: w.root });
  if (pointer) lines.push(pointer);
  return { data: { ...r, ...(pointer ? { scenePointer: pointer } : {}) }, text: lines.join('\n') };
}

/**
 * `pixelriver wiki verdict ["<the owner's words, word for word>"] [--at "<time>"] --on <area> --verdict
 * accepted|rejected|mixed|skipped [--build <sha>] [--follow-up "<what the build does next>"]`, or
 * `pixelriver wiki verdict --reset --on <area> --follow-up "<what the reset changes>"` (the design reset after two rejections).
 */
async function runVerdict({ cwd, argv, flags }: Ctx) {
  if (flags.build === true) usage('--build needs a value (the short commit the owner judged)');
  const str = (k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]).trim());
  const form = 'Usage: pixelriver wiki verdict "<the owner\'s words, word for word>" | --at "<time of their message in brief.md>" --on <area> --verdict accepted|rejected|mixed|skipped [--build <sha>] [--follow-up "<what happens next>"]  |  pixelriver wiki verdict --reset --on <area> --follow-up "<what the reset changes>"';
  const words = argv.join(' ').trim();
  const at = str('at');
  const area = str('on');
  const verdict = str('verdict');
  const reset = flags.reset === true;
  if (!area) usage(`--on names the area judged (core-loop, combat, music, art, controls… or a label of your own)\n${form}`);
  if (reset) {
    if (verdict !== undefined || words || at) usage('--reset records the design reset (your decision, not the owner\'s words): give --on and --follow-up only');
  } else {
    if (!words && !at) usage(form);
    if (words && at) usage('give the owner\'s words or --at (the time of their message already in brief.md), not both');
    if (!verdict) usage(`--verdict is one of accepted, rejected, mixed, skipped\n${form}`);
  }
  const w = resolveWiki(cwd);
  const { nextAfterVerdict, recordVerdict } = await import('../verdicts.mts');
  let r: Awaited<ReturnType<typeof recordVerdict>>;
  try {
    r = await recordVerdict(w.root, { words: words || null, at: at ?? null, area, verdict: verdict ?? null, build: str('build') ?? null, followUp: str('follow-up') ?? null, reset });
  } catch (err) {
    if (err instanceof CliError) throw err;
    fail(errText(err), 1);
  }
  const v = r.verdict;
  const lines = [];
  if (!r.written) lines.push(`${w.rel}/verdicts.md:${v.line} already has this verdict (${v.area}: ${v.verdict}, ${v.when}): nothing changed`);
  else {
    lines.push(`${w.rel}/verdicts.md:${v.line}${r.created ? ' (new page, linked from game.md\'s Wiki map)' : ''}: ${v.when} ${v.area} ${v.verdict} on build ${v.build}${v.followUp ? `; follow-up: ${clip(v.followUp, 100)}` : ''}`);
    if (r.brief) lines.push(`pixelriver/sources/brief.md: the words under "${r.brief}"${at ? ` (from the request at ${at}, now marked n/a: a verdict)` : ''}`);
  }
  const next = nextAfterVerdict(r);
  if (next) lines.push(next);
  for (const n of r.notes) lines.push(`note: ${n}`);
  return { data: { wiki: w.rel, ...r }, text: lines.join('\n') };
}

async function runSync({ cwd, flags, env }: Ctx) {
  const { SYNC_PARTS, syncWiki } = await import('../wiki-records.mts');
  let only = null;
  if (flags.only !== undefined) {
    if (typeof flags.only !== 'string') usage(`--only needs a list: ${SYNC_PARTS.join(',')}`);
    only = flags.only.split(',').map((s) => s.trim()).filter(Boolean);
    const bad = only.filter((p) => !SYNC_PARTS.includes(p));
    if (bad.length || !only.length) usage(`--only takes ${SYNC_PARTS.join(', ')} (comma-separated)`);
  }
  const w = resolveWiki(cwd);
  const r = await syncWiki(w.root, { only, ...(env ? { env } : {}) });
  const lines = r.changes.length ? [`${w.rel}: ${count(r.changes.length, 'page')} written from the records (indexes updated):`, ...r.changes.map((c) => `  ${c.page}: ${c.what}`)] : [`${w.rel}: nothing to change: the records already match`];
  for (const n of r.notes) lines.push(`note: ${n}`);
  if (r.changes.length) lines.push('review the changed pages (git diff)');
  return { data: { ...r }, text: lines.join('\n') };
}

/**
 * The `pixelriver services spend` total line (and, with balance, its balance lines), or null when it prints none. When
 * the command fails, the line says so with its error: the note never reads "no paid calls" for a spend it could not read.
 */
async function spendLine(ctx: Ctx, balance: boolean) {
  try {
    // ctx.deps.servicesRun: the `pixelriver services` command (tests pass their own)
    const run = ctx.deps?.servicesRun ?? (await import('./services.mts')).run;
    const r = await run({ ...ctx, argv: ['spend'], flags: { balance }, json: false });
    const lines = String(r.text ?? '').split('\n');
    const total = lines.find((l) => /^total:/.test(l));
    const extra = balance ? lines.filter((l) => / balance since /.test(l)) : [];
    return total ? [total.replace(/^total:\s*/, ''), ...extra].join(' ') : null;
  } catch (err) {
    return `unknown: pixelriver services spend failed (${errText(err).replace(/\s+/g, ' ').slice(0, 160)})`;
  }
}

async function runNote(ctx: Ctx) {
  const { argv, cwd, flags } = ctx;
  if (argv[0] !== 'final' || argv.length > 1) usage('Usage: pixelriver wiki note final [--replace | --refresh-time] [--print] [--balance]');
  const refreshTime = flags['refresh-time'] === true;
  if (refreshTime && flags.replace === true) usage('--refresh-time rewrites only the clock lines (the first line and Build time) and --replace the whole note: give one of them');
  const w = resolveWiki(cwd);
  const spend = refreshTime ? null : await spendLine(ctx, flags.balance === true);
  const { finalNoteReport } = await import('../wiki-records.mts');
  const print = flags.print === true;
  // the note, where the game runs (and how to start it), the wiki health line, the ship check (result, weight, waivers,
  // commit-gate reasons) and the owner's last message
  const r = await finalNoteReport(w.root, { spend, replace: flags.replace === true, write: !print, refreshTime, ...(ctx.env ? { env: ctx.env } : {}), ...(ctx.deps ? { deps: ctx.deps } : {}) });
  // a budget whose clock still runs (no stage=done yet): the time is counted to now
  const running = r.running ? '\nthe clock is still running (no budget.doneAt): after "pixelriver project set stage=done", "pixelriver wiki note final --refresh-time" ends the build time there and keeps your edits' : '';
  const next = r.next.length ? `\n${r.next.join('\n')}` : '';
  let text;
  if (print) text = r.text.trimEnd();
  else if (refreshTime) text = `${r.written ? 'rewrote' : 'kept (already current)'} ${r.headline ? 'the first line and the Build time line' : 'the Build time line'} of "## Final note" in ${w.rel}/game.md; the rest of the note is as you left it:\n\n${r.text.trimEnd()}${running}${next}`;
  else {
    // a draft before stage=done is replaced by the note run at done; one written now is such a draft
    const what = r.draftReplaced ? `replaced the draft "## Final note" written before stage=done ("${r.draftReplaced.slice(0, 80)}${r.draftReplaced.length > 80 ? '…' : ''}") in ${w.rel}/game.md` : `${r.replaced ? 'rewrote' : 'wrote'} "## Final note" in ${w.rel}/game.md`;
    const draft = /^\s*Not done yet \(stage: /m.test(r.text) ? '\nthis is a draft (the stage is not done yet): "pixelriver wiki note final" at done replaces it from the records' : '';
    text = `${what} from the records:\n\n${r.text.trimEnd()}\n\nedit it: check each line in plain words (a halt is left out of the build time only once recorded: "pixelriver budget pause <minutes> --reason <why>"), then "pixelriver wiki lint"${draft}${running}${next}`;
  }
  return { data: { wiki: w.rel, ...r }, text };
}

function runSearch({ cwd, argv, flags }: Ctx) {
  const query = argv.join(' ').trim();
  if (!query) usage('Usage: pixelriver wiki search <query> [--limit N]');
  const limit = flags.limit === undefined ? 10 : Number(flags.limit);
  if (!Number.isInteger(limit) || limit < 1) usage('--limit must be a positive integer');
  const w = resolveWiki(cwd);
  const results = search(w.wikiRoot, query, { limit });
  const text = results.length
    ? results.map((r) => `${w.rel}/${r.path}  (${r.score})  ${r.title}${r.description ? ` - ${r.description}` : ''}`).join('\n')
    : `no wiki pages match "${query}"`;
  return { data: { wiki: w.rel, query, results }, text };
}

// ------------------------------------------------------------------------------------------------- owners, brief, learn, inbox

/**
 * After a new decision page: the lines on other pages that may still state the old fact. Never fails the command.
 * One helper for `wiki new` and `wiki new --batch`: pass each spec with the path it was created at, then append
 * `text` to the command's text and `data` (when non-empty) as `mayStillSay`.
 */
async function decisionEchoesOf(w: { wikiRoot: string; rel: string }, specs: Array<{ path?: string; type?: string; title?: string; description?: string }>) {
  const decisions = specs.filter((s): s is typeof s & { path: string } => typeof s?.path === 'string' && s.path !== '' && (/^decision$/i.test(String(s.type ?? '')) || s.path.startsWith('decisions/')));
  if (!decisions.length) return { data: [], text: '' };
  try {
    const { decisionEchoes, decisionTerms } = await import('../wiki-owners.mts');
    const exclude = decisions.map((d) => d.path);
    const data = [];
    const parts = [];
    for (const d of decisions) {
      const title = d.title ?? path.posix.basename(d.path, '.md').replace(/-/g, ' ');
      const hits = decisionEchoes(w.wikiRoot, { title, description: d.description ?? '', exclude });
      data.push({ page: d.path, lines: hits });
      parts.push(
        hits.length
          ? `\npages that may still state what ${w.rel}/${d.path} changes (check each line: update it, or link the decision):\n${hits.map((h) => `  ${w.rel}/${h.page}:${h.line}: ${h.text}`).join('\n')}`
          : `\nno other page repeats the terms of ${w.rel}/${d.path} (${decisionTerms(`${title} ${d.description ?? ''}`).slice(0, 6).join(', ') || 'none'})`,
      );
    }
    return { data: data.filter((d) => d.lines.length), text: parts.join('') };
  } catch {
    return { data: [], text: '' };
  }
}

const OWNER_KIND = ['', 'tuning row', 'pixelriver_code', 'architecture map', 'citation'];
/** Owner pages, learnings and decisions `pixelriver wiki owners` shows per file without --all (the newest learnings and decisions). */
const OWNERS_SHOWN = 3;
/** Characters `pixelriver wiki owners` prints for many files without --all: whole files only, then how to narrow it. */
export const OWNERS_TEXT_MAX = 20_000;

/** `pixelriver wiki owners <file…> | --changed | --since <commit> [--all]` */
async function runOwners({ cwd, argv, flags }: Ctx) {
  if (flags.since === true) usage('--since needs a commit (a sha, a tag or HEAD~3)');
  const since = typeof flags.since === 'string' ? flags.since : null;
  if (since !== null && (!since.trim() || since.startsWith('-'))) usage('--since needs a commit (a sha, a tag or HEAD~3)');
  const changed = flags.changed === true;
  if (!argv.length && !changed && since === null) usage('Usage: pixelriver wiki owners <file…> | --changed | --since <commit> [--all]');
  const w = resolveWiki(cwd);
  const { projectRel, wikiOwners } = await import('../wiki-owners.mts');
  const { newestDecisionsFirst } = await import('../wiki-brief.mts');
  // a path that is not a file inside the project has no owner page: it is named as such, never looked up
  const outside = argv.filter((f) => projectRel(w.root, f, cwd) === null).map((f) => toPosix(f));
  const files = argv.map((f) => projectRel(w.root, f, cwd)).filter((f) => f !== null);
  let results;
  try {
    results = files.length || changed || since !== null ? wikiOwners(w.root, files, { since, changed }) : [];
  } catch (err) {
    fail(`${errText(err)}: name the files instead (pixelriver wiki owners src/a.ts src/b.ts)`, 1);
  }
  const all = flags.all === true;
  const max = all ? Infinity : OWNERS_SHOWN;
  const lines: string[] = [];
  for (const f of outside) lines.push(`${f} (outside the project ${toPosix(w.root)}: pixelriver wiki owners reads this project's files)`);
  if (!results.length && !outside.length) lines.push(`no files changed under src/, public/ or index.html${since ? ` since ${since}` : ' (uncommitted)'}`);
  let size = lines.join('\n').length;
  let shown = 0;
  for (const r of results) {
    const block = [`${r.file}${r.exists ? '' : ' (no such file)'}`];
    if (!r.owners.length) block.push(`  no wiki page names it: add it to the Architecture map on ${w.rel}/tech/stack.md (a "Wiki page" column names its owner) or a pixelriver_code glob on the page that owns it`);
    r.owners.slice(0, max).forEach((o, i) => block.push(`  ${i + 1}. ${w.rel}/${o.page}${o.line ? `:${o.line}` : ''}${o.section ? ` § ${o.section}` : ''} (${OWNER_KIND[o.rank]}: ${o.reason})`));
    // learnings.md is newest first, so its first entries are the newest; decisions by the day in their page names
    const decisions = newestDecisionsFirst(r.decisions);
    for (const l of r.learnings.slice(0, max)) block.push(`  learning: ${w.rel}/learnings.md:${l.line} ${l.title}`);
    for (const d of decisions.slice(0, max)) block.push(`  decision (${d.status ?? 'no status'}): ${w.rel}/${d.page} ${d.title}`);
    const more = [
      r.owners.length > max ? count(r.owners.length - max, 'more owner page') : '',
      r.learnings.length > max ? count(r.learnings.length - max, 'more learning') : '',
      decisions.length > max ? count(decisions.length - max, 'more decision') : '',
    ].filter(Boolean);
    if (more.length) block.push(`  … ${more.join(', ')}: pixelriver wiki owners ${r.file} --all`);
    const text = block.join('\n');
    // whole files only, so a cut never hides the end of one file's owners
    if (!all && shown > 0 && size + text.length + 1 > OWNERS_TEXT_MAX) break;
    lines.push(...block);
    size += text.length + 1;
    shown += 1;
  }
  if (shown < results.length) {
    const narrow = files.length ? 'fewer files per call' : `name the files (pixelriver wiki owners <file…>)${since !== null ? ', or a later --since commit' : ''}`;
    lines.push(`… ${count(results.length - shown, 'more file')} not shown (the text stops near ${OWNERS_TEXT_MAX} characters): ${narrow}; --all prints every one`);
  }
  return { data: { wiki: w.rel, files: results, ...(outside.length ? { outside } : {}) }, text: lines.join('\n') };
}

/** `pixelriver wiki brief <area|page|file…> [--for code|assets|review] [--out <file>]` */
async function runBrief({ cwd, argv, flags }: Ctx) {
  const { BRIEF_KINDS, buildBrief } = await import('../wiki-brief.mts');
  if (!argv.length) usage(`Usage: pixelriver wiki brief <area|page|src path…> [--for ${BRIEF_KINDS.join('|')}] [--out .pixelriver/briefs/<name>.md]`);
  const kind = flags.for === undefined ? 'code' : flags.for;
  const isKind = (k: unknown): k is 'code' | 'assets' | 'review' => typeof k === 'string' && BRIEF_KINDS.includes(k);
  if (!isKind(kind)) usage(`--for must be one of: ${BRIEF_KINDS.join(', ')}`);
  if (flags.out === true) usage('--out needs a file (.pixelriver/briefs/<name>.md)');
  const w = resolveWiki(cwd);
  const b = buildBrief(w.root, argv, { for: kind, cwd });
  const summary = { wiki: w.rel, for: kind, targets: b.targets, sections: b.sections, omitted: b.omitted, learnings: b.learnings, learningsListed: b.learningsListed, decisions: b.decisions, characters: b.markdown.length };
  if (typeof flags.out !== 'string') return { data: { ...summary, markdown: b.markdown }, text: b.markdown.trimEnd() };
  const out = path.resolve(cwd, flags.out);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, b.markdown);
  const shown = toPosix(path.relative(cwd, out)) || out;
  const unknown = b.targets.unknown.length ? `\nno page matched: ${b.targets.unknown.join(', ')}` : '';
  return {
    data: { ...summary, file: out },
    text: `wrote ${shown} (${b.markdown.length} characters: ${count(b.sections.length, 'section')}${b.omitted.length ? ` quoted and ${b.omitted.length} listed under Not quoted` : ''}, ${count(b.learnings.length, 'learning')}${b.learningsListed.length ? ` in full and ${b.learningsListed.length} by title` : ''}, ${count(b.decisions.length, 'decision')}); name this file in the subagent or workflow prompt${b.omitted.length ? `; for the rest, fewer targets per brief (pixelriver wiki brief ${b.omitted[0].page})` : ''}${unknown}`,
  };
}

/** `pixelriver wiki learn "<area>: <title>" --symptom … --cause … --fix … [--files a,b] [--pixelriver] [--scope machine|game]` */
async function runLearn({ cwd, argv, flags }: Ctx) {
  const { FIELD_MAX, appendLearning, splitLearnTitle } = await import('../wiki-learn.mts');
  const head = splitLearnTitle(argv.join(' '));
  const form = 'Usage: pixelriver wiki learn "<area>: <title>" --symptom "<what went wrong>" --cause "<why>" --fix "<what works, with the exact command or location>" [--files a,b] [--pixelriver] [--scope machine|game]';
  if (!head) usage(form);
  const field = (k: string) => {
    const v = flags[k];
    if (typeof v !== 'string' || v.trim().length < 3) usage(`--${k} needs a few words (${form.slice(7)})`);
    if (v.length > FIELD_MAX) usage(`--${k} is ${v.length} characters; keep it under ${FIELD_MAX} (one entry per gotcha)`);
    return v.replace(/\s+/g, ' ').trim();
  };
  const files: string[] = [];
  // --scope: the author's call on whether the entry is about this machine (kept out of the cross-game store) or the game
  const scopeFlag = flags.scope;
  const scope: 'machine' | 'game' | null = scopeFlag === undefined ? null : scopeFlag === 'machine' || scopeFlag === 'game' ? scopeFlag : usage(`--scope is machine (about this machine: kept out of pixelriver learnings harvest) or game (${form.slice(7)})`);
  const entry = { area: head.area, title: head.title, symptom: field('symptom'), cause: field('cause'), fix: field('fix'), files, pixelriver: flags.pixelriver === true, scope };
  if (flags.files === true) usage('--files needs a comma-separated list of project paths');
  const w = resolveWiki(cwd);
  const { projectRel } = await import('../wiki-owners.mts');
  const missing = [];
  for (const f of typeof flags.files === 'string' ? flags.files.split(',').map((s) => s.trim()).filter(Boolean) : []) {
    const rel = projectRel(w.root, f, cwd);
    if (!rel) usage(`--files takes paths inside the project; ${f} is outside it (put an outside location in --fix)`);
    entry.files.push(rel);
    if (!existsSync(path.join(w.root, rel))) missing.push(rel);
  }
  const r = appendLearning(w.root, w.wikiRoot, entry);
  buildIndexes(w.wikiRoot);
  appendLog(w.wikiRoot, `Learning recorded on learnings.md: ${r.heading}`, { kind: 'Update' });
  const notes = missing.length ? [`note: ${missing.join(', ')} not found in the project (kept as written)`] : [];
  // a file the starter gave the game: its trap may be PixelRiver's, which only --pixelriver brings to the maintainers
  const { starterFiles, starterNote } = await import('../learnings-store.mts');
  const starter = entry.pixelriver ? null : await starterFiles(projectIfAny(w.root), entry.files, { root: w.root });
  if (starter?.files.length) notes.push(starterNote(starter, `${w.rel}/learnings.md:${r.line}`));
  return {
    data: { wiki: w.rel, ...r, files: entry.files, ...(starter?.files.length ? { starter } : {}) },
    text: [`added "${r.heading}" to ${w.rel}/learnings.md:${r.line} (newest first${r.replaced ? '; it replaces the "None yet." placeholder' : ''}) and logged it in log.md`, ...notes].join('\n'),
  };
}

/** `pixelriver wiki tried "<idea>" --result "<measured>" [--on "<open problem>"]`: a fix that did not work. */
async function runTried({ cwd, argv, flags }: Ctx) {
  const { FIELD_MAX, appendTried } = await import('../wiki-learn.mts');
  const form = 'Usage: pixelriver wiki tried "<what you tried>" --result "<what you measured>" [--on "<the open problem>"]';
  const idea = argv.join(' ').replace(/\s+/g, ' ').trim();
  if (idea.length < 3) usage(form);
  const text = (k: string): string => {
    const v = flags[k];
    if (typeof v !== 'string' || v.trim().length < 3) usage(`--${k} needs a few words (${form.slice(7)})`);
    if (v.length > FIELD_MAX) usage(`--${k} is ${v.length} characters; keep it under ${FIELD_MAX}`);
    return v.replace(/\s+/g, ' ').trim();
  };
  if (idea.length > FIELD_MAX) usage(`the idea is ${idea.length} characters; keep it under ${FIELD_MAX}`);
  const result = text('result');
  const on = flags.on === undefined ? null : text('on');
  const w = resolveWiki(cwd);
  const r = appendTried(w.root, w.wikiRoot, { idea, result, on });
  buildIndexes(w.wikiRoot);
  appendLog(w.wikiRoot, `Tried and did not work, on learnings.md "${clip(r.problem, 80)}": ${clip(idea, 80)} (${clip(result, 80)})`, { kind: 'Update' });
  return {
    data: { wiki: w.rel, ...r, idea, result },
    text: `recorded on ${w.rel}/learnings.md:${r.line} under ${r.created ? 'a new open problem' : 'the open problem'} "${clip(r.problem, 100)}": tried ${clip(idea, 100)}, result: ${clip(result, 100)}. Session start lists it while the problem stays under ## Open questions; once solved, move the answer into an entry (pixelriver wiki learn) and remove the problem`,
  };
}

/** Room `wiki inbox` and `wiki unfiled` keep under AGENT_OUTPUT_BUDGET for their first and closing lines. */
const LIST_RESERVE = 2000;
/** An inbox item line of .pixelriver/wiki-inbox.md, as wiki-learn.mts addToInbox writes it. */
const INBOX_ITEM_RE = /^- \[(?:Learning|Wiki)\] /;

type InboxItem = { kind: 'Learning' | 'Wiki'; text: string; from: string | null };
const inboxLine = (it: InboxItem, i: number) => `  ${i + 1}. ${it.kind}: ${it.text}${it.from ? ` (${it.from})` : ''}`;

/** How many of the first items fit in `room` characters as inboxLine shows them (at least one). */
function inboxFit(items: InboxItem[], room: number): number {
  let size = 0;
  let n = 0;
  for (const it of items) {
    const add = inboxLine(it, n).length + 1;
    if (n > 0 && size + add > room) break;
    size += add;
    n += 1;
  }
  return n;
}

/** `pixelriver wiki inbox [--keep]`: the report lines subagents left, then cleared. */
async function runInbox({ cwd, flags }: Ctx) {
  const { INBOX_ARCHIVE, INBOX_FILE, LOCK_DIR, inboxItems, takeInbox, withLock } = await import('../wiki-learn.mts');
  const { isoDateTime } = await import('../dates.mts');
  const w = resolveWiki(cwd);
  const keep = flags.keep === true;
  const room = AGENT_OUTPUT_BUDGET - LIST_RESERVE;
  let items: InboxItem[];
  let waiting: number;
  let kept: InboxItem[] = [];
  if (keep) {
    kept = inboxItems(w.root);
    waiting = kept.length;
    items = kept.slice(0, inboxFit(kept, room));
  } else {
    // only the items one tool view shows are cleared: the rest stay in the inbox for the next run, so an agent is never
    // told a line was handled that it never saw. Under the inbox's own lock, as takeInbox clears it
    const taken = withLock(path.join(w.root, LOCK_DIR, 'wiki-inbox.lock'), () => {
      const all = inboxItems(w.root);
      const n = inboxFit(all, room);
      if (n === all.length) return { items: all, waiting: all.length, whole: true };
      const file = path.join(w.root, INBOX_FILE);
      const lines = readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split('\n');
      const out: string[] = [];
      const gone: string[] = [];
      for (const line of lines) (INBOX_ITEM_RE.test(line) && gone.length < n ? gone : out).push(line);
      appendFileSync(path.join(w.root, INBOX_ARCHIVE), `## taken ${isoDateTime(new Date())}\n${gone.join('\n')}\n\n`);
      writeFileSync(file, out.join('\n'));
      return { items: all.slice(0, n), waiting: all.length, whole: false };
    }, { what: INBOX_FILE });
    // everything fits: takeInbox clears the inbox as it always has
    items = taken.whole ? takeInbox(w.root, { keep: false }) : taken.items;
    waiting = taken.whole ? items.length : taken.waiting;
  }
  if (!items.length) return { data: { wiki: w.rel, items: [] }, text: `the wiki inbox is empty (${toPosix(INBOX_FILE)})` };
  const left = waiting - items.length;
  const lines = [`${count(waiting, 'report line')} from subagents${left ? ` (the first ${items.length} below; the text stops near ${AGENT_OUTPUT_BUDGET} characters)` : ''}:`, ...items.map(inboxLine)];
  lines.push('next: for each Learning line run pixelriver wiki learn "<area>: <title>" --symptom … --cause … --fix …; for each Wiki line edit the named page, then pixelriver wiki log');
  if (keep) lines.push(`kept in ${toPosix(INBOX_FILE)} (--keep)${left ? `; ${left} more not shown` : ''}`);
  else if (left) lines.push(`cleared these ${items.length} from ${toPosix(INBOX_FILE)} (a copy is in ${toPosix(INBOX_ARCHIVE)}); ${left} more wait there: handle these, then run pixelriver wiki inbox again`);
  else lines.push(`cleared ${toPosix(INBOX_FILE)}; a copy is in ${toPosix(INBOX_ARCHIVE)}`);
  // --json lists every item --keep left waiting; without --keep, the ones cleared
  return { data: { wiki: w.rel, items: keep ? kept : items, cleared: !keep, left }, text: lines.join('\n') };
}

// ---------------------------------------------------------------------------------------------
// The owner's words kept and decisions filed

/**
 * `pixelriver wiki decision "<what was decided>" --why "<why>" [--by user|agent] [--source "<their words>"]… [--at "<brief.md
 * time>" [--q <n>]] [--instead "<option>: <why not>"]… [--changes a.md,b.md] [--supersedes decisions/<old>.md]
 * [--slug <s>]`, or `pixelriver wiki decision --at "<time>" --na "<why it decides nothing>"`.
 */
async function runDecision({ cwd, argv, flags, rawArgv }: Ctx) {
  const str = (k: string) => (typeof flags[k] === 'string' ? flags[k] : flags[k] === true ? usage(`--${k} needs a value`) : undefined);
  const form = 'Usage: pixelriver wiki decision "<what was decided>" --why "<why>" [--by user|agent] [--source "<the owner\'s words>"]… [--at "<brief.md block time>" [--q <n>]] [--instead "<option>: <why not>"]… [--changes a.md,b.md] [--supersedes decisions/<old>.md]  |  pixelriver wiki decision --at "<time>" --na "<why it decides nothing>"';
  // --update takes no value: a word after it (when the CLI does not know it as a boolean) is the decision's text
  const update = flags.update === true || (typeof flags.update === 'string' && flags.update !== 'false');
  const what = [...(typeof flags.update === 'string' && flags.update !== 'true' && flags.update !== 'false' ? [flags.update] : []), ...argv].join(' ').trim();
  const at = str('at');
  const na = str('na');
  const w = resolveWiki(cwd);
  const { decideNothing, writeDecision } = await import('../wiki-decision.mts');
  if (na !== undefined) {
    if (!at) usage('--na marks a brief.md block: give it with --at "<time>"');
    if (what) usage('--na says the block decides nothing: give no decision text with it');
    const r = decideNothing(w.root, at, na);
    return { data: { wiki: w.rel, ...r }, text: `pixelriver/sources/brief.md "${r.heading}": ${r.written ? `marked "no decision: ${na}"` : 'already marked: nothing changed'}` };
  }
  if (!what) usage(form);
  const q = str('q');
  if (q !== undefined && !/^\d{1,2}$/.test(q)) usage('--q takes the question number of an Answer block (1, 2, …)');
  const list = (k: string) => (str(k) ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  let r: ReturnType<typeof writeDecision>;
  try {
    r = writeDecision(w.root, w.wikiRoot, {
      what,
      why: str('why') ?? '',
      by: str('by') ?? null,
      // one decision may rest on several of the owner's quotes: every --source is kept
      source: sourcesOf(rawArgv, str('source')),
      at: at ?? null,
      q: q === undefined ? null : Number(q),
      instead: collectRepeated(rawArgv ?? [], 'instead').filter(Boolean),
      changes: list('changes'),
      supersedes: str('supersedes') ?? null,
      slug: str('slug') ?? null,
      update,
    });
  } catch (err) {
    if (err instanceof CliError) throw err;
    fail(errText(err), 1);
  }
  const lines = [`${r.updated ? 'updated' : 'created'} ${w.rel}/${r.page} (status stable${r.block ? `, cites pixelriver/sources/brief.md "${r.block.heading}"` : ''})`];
  if (r.recorded) lines.push(`recorded the owner's words first: pixelriver/sources/brief.md "${r.recorded}"`);
  for (const p of r.linked) lines.push(`linked from ${w.rel}/${p} under ## Decisions`);
  if (r.deprecated) lines.push(`${w.rel}/${str('supersedes')}: status deprecated, superseded_by /${r.page}`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  lines.push(`indexes rebuilt; logged in ${w.rel}/log.md (Decision)`);
  const echoes = await decisionEchoesOf(w, [{ path: r.page, type: 'Decision', title: what }]);
  return { data: { wiki: w.rel, ...r, ...(echoes.data.length ? { mayStillSay: echoes.data } : {}) }, text: `${lines.join('\n')}${echoes.text}` };
}

/** Every --source value in order (a repeated flag keeps them all), else the one flags gave, else null. */
function sourcesOf(rawArgv: string[] | undefined, one: string | undefined) {
  const all = collectRepeated(rawArgv ?? [], 'source').filter((s) => s.trim());
  return all.length > 1 ? all : one ?? (all[0] ?? null);
}

/** `pixelriver wiki unfiled [--json]`: the owner decisions and bake-offs the wiki does not hold yet, each with its command. */
async function runUnfiled({ cwd }: Ctx) {
  const w = resolveWiki(cwd);
  const { bakeoffLine, blockWords, unfiledItems } = await import('../wiki-unfiled.mts');
  const u = unfiledItems(w.root, { wikiRoot: w.wikiRoot });
  const lines = [];
  const running = u.bakeoffs.filter((b) => !b.judged).length;
  lines.push(u.count || u.bakeoffs.length
    ? `${w.rel}: ${u.count} thing${u.count === 1 ? '' : 's'} the wiki does not hold yet${running ? ` (and ${running} bake-off${running === 1 ? '' : 's'} still being run)` : ''}`
    : `${w.rel}: nothing unfiled (every owner decision in pixelriver/sources/brief.md is filed; no bake-off is open)`);
  // a long-lived game can hold hundreds of unfiled blocks: the list stops whole entries near the budget, so the host's
  // tool view never cuts it, and --json still lists every one
  let room = AGENT_OUTPUT_BUDGET - LIST_RESERVE - lines[0].length;
  const fits = (entry: string[]) => {
    const size = entry.join('\n').length + 1;
    if (size > room) return false;
    room -= size;
    return true;
  };
  const cut = (n: number, what: string) => `  … ${count(n, what)} not shown (the text stops near ${AGENT_OUTPUT_BUDGET} characters): file these, then run pixelriver wiki unfiled again; --json lists every one`;
  if (u.decisions.length) {
    lines.push(`owner decisions (${u.decisions.length}):`);
    let shown = 0;
    for (const d of u.decisions) {
      const entry = [
        `  pixelriver/sources/brief.md:${d.line} ${d.heading}: ${blockWords(d)}`,
        `    file it: ${d.commands.decide}`,
        `    decides nothing: ${d.commands.none}; asks for a change: pixelriver wiki request --at "${d.time ?? d.heading}" --task "<task> — accept: <observable>"`,
      ];
      if (!fits(entry)) break;
      lines.push(...entry);
      shown += 1;
    }
    if (shown < u.decisions.length) lines.push(cut(u.decisions.length - shown, 'more owner decision'));
  }
  if (u.bakeoffs.length) {
    lines.push(`bake-offs not decided (${u.bakeoffs.length}):`);
    let shown = 0;
    for (const b of u.bakeoffs) {
      const entry = [`  ${bakeoffLine(b)}`];
      if (!fits(entry)) break;
      lines.push(...entry);
      shown += 1;
    }
    if (shown < u.bakeoffs.length) lines.push(cut(u.bakeoffs.length - shown, 'more bake-off'));
  }
  // sessions that ran before PixelRiver kept the owner's words: their earlier relays and answers need the backfill
  const { notedTranscripts } = await import('../wiki-capture.mts');
  const backfill = notedTranscripts(w.root).filter((t: { backfill?: boolean; captured?: boolean; path: string }) => t.backfill && !t.captured && existsSync(t.path));
  if (backfill.length) lines.push(`${backfill.length} session transcript${backfill.length === 1 ? '' : 's'} ran before PixelRiver kept the owner's words and ${backfill.length === 1 ? 'was' : 'were'} never backfilled: pixelriver wiki capture (--dry-run lists first), then pixelriver wiki unfiled again`);
  const decisions = u.decisions.map(({ kind, heading, line, time, ownerWords, missing, filedBy, commands }) => ({ kind, heading, line, time, ownerWords, missing, filedBy, commands }));
  return { data: { wiki: w.rel, count: u.count, decisions, bakeoffs: u.bakeoffs, backfill: backfill.map((t: { path: string }) => toPosix(t.path)) }, text: lines.join('\n') };
}

/**
 * `pixelriver wiki capture [--transcript <file.jsonl>] [--dry-run]`: backfill the owner's words from a session transcript;
 * with no --transcript, from every session transcript the prompt hook noted (.pixelriver/hooks/transcripts.json).
 */
async function runCapture({ cwd, flags }: Ctx) {
  const form = 'Usage: pixelriver wiki capture [--transcript <session.jsonl>] [--dry-run] (a backfill of the owner\'s words the hooks did not see; with no --transcript, the session transcripts the prompt hook noted)';
  if (flags.transcript !== undefined && typeof flags.transcript !== 'string') usage(form);
  const dryRun = flags['dry-run'] === true || flags['dry-run'] === 'true';
  const w = resolveWiki(cwd);
  const { TRANSCRIPTS_FILE, captureCandidates, captureTranscript, markCaptured } = await import('../wiki-capture.mts');
  const { requestStamp } = await import('../wiki-request.mts');
  let files;
  if (typeof flags.transcript === 'string') {
    const abs = path.resolve(cwd, flags.transcript);
    if (!existsSync(abs)) fail(`no transcript at ${flags.transcript}`, 1);
    files = [abs];
  } else {
    files = captureCandidates(w.root).map((t: { path: string }) => t.path);
    if (!files.length) usage(`${form}. No session transcript is noted in ${toPosix(TRANSCRIPTS_FILE)} yet: give one with --transcript`);
  }
  const plural = (n: number, s: string) => `${n} ${s}${n === 1 ? '' : 's'}`;
  // local time, as the block headings carry it
  const when = (e: { at?: string | null }) => (e.at && Number.isFinite(Date.parse(e.at)) ? requestStamp(new Date(e.at), { seconds: true }) : 'unknown time');
  const lines = [];
  const results = [];
  for (const abs of files) {
    const r = captureTranscript(w.root, abs, { dryRun });
    results.push({ transcript: toPosix(abs), ...r });
    const relays = r.write.filter((e) => e.kind === 'relayed').length;
    const typed = r.write.filter((e) => e.kind === 'request').length;
    const answers = r.write.length - relays - typed;
    const requests = r.write.filter((e) => e.request && e.kind === 'answer').length;
    const asks = requests ? ` (${requests} of them also ${requests === 1 ? 'asks' : 'ask'} for a change: a request block)` : '';
    const mid = r.write.filter((e) => e.midTurn).length + r.have.filter((e) => e.midTurn).length;
    const typedText = typed ? ` and ${plural(typed, 'request')} the owner typed mid-turn` : '';
    lines.push(`${path.basename(abs)}: ${plural(r.found, 'message')} with the owner's words${mid ? ` (${mid} delivered mid-turn, inside a system reminder: no hook saw ${mid === 1 ? 'it' : 'them'})` : ''}; ${dryRun ? 'would record' : 'recorded'} ${plural(relays, 'relay')} and ${plural(answers, 'answer')}${asks}${typedText}${r.have.length ? `, ${r.have.length} already in pixelriver/sources/brief.md` : ''}${dryRun ? ' (dry run: nothing written)' : ''}`);
    for (const e of r.write) {
      lines.push(`  ${dryRun ? 'would record' : e.written === false ? 'already there' : 'recorded'} "${e.heading}" (transcript line ${e.line}, ${when(e)}${e.midTurn ? ', mid-turn' : ''})`);
      const words = e.kind === 'relayed' ? e.relay.ownerWords : e.questions ? e.questions.map((x: { answer: unknown }) => x.answer) : [e.words];
      lines.push(`    the owner's words: ${words.map((x: unknown) => `"${clip(String(x).replace(/\s+/g, ' '), 140)}"`).join(' | ')}`);
    }
    for (const e of r.have) lines.push(`  already in pixelriver/sources/brief.md: "${e.heading}" (transcript line ${e.line}, ${when(e)}${e.midTurn ? ', mid-turn' : ''})`);
    const s = r.skipped;
    const midOf = (list: ReadonlyArray<{ midTurn?: boolean }>) => list.filter((n) => n.midTurn).length;
    const skips = [
      s.interview ? `${plural(s.interview, 'answer')} the interview asked (it files its own)` : '',
      s.notes.length ? `${plural(s.notes.length, 'message')} from other sessions that quote no owner words${midOf(s.notes) ? ` (${midOf(s.notes)} mid-turn)` : ''} (${s.notes.map((n: { from: string; at?: string | null; first: string }) => `${n.from} ${when(n)}: "${clip(n.first, 60)}"`).join('; ')})` : '',
      s.plain?.length ? `${plural(s.plain.length, 'message')} the owner typed mid-turn that ${s.plain.length === 1 ? 'asks for nothing and answers' : 'ask for nothing and answer'} no question (${s.plain.map((n: { at?: string | null; first: string }) => `${when(n)}: "${clip(n.first, 60)}"`).join('; ')})` : '',
      s.images ? `${plural(s.images, 'mid-turn message')} from the owner with only an image` : '',
      s.agents ? plural(s.agents, 'subagent message') : '',
      s.notifications ? plural(s.notifications, 'task notification') : '',
      s.summaries ? `${s.summaries} compaction ${s.summaries === 1 ? 'summary' : 'summaries'}` : '',
      s.unparsed ? `${plural(s.unparsed, 'line')} too long or not JSON` : '',
    ].filter(Boolean);
    if (skips.length) lines.push(`skipped: ${skips.join('; ')}${s.midTurn ? ` (${s.midTurn} of them delivered mid-turn)` : ''}`);
  }
  const written = results.flatMap((r) => r.write).filter((e) => e.written !== false);
  if (!dryRun) {
    markCaptured(w.root, files);
    if (written.some((e) => !e.request)) lines.push('file each with pixelriver wiki decision (pixelriver wiki unfiled lists them with the command)');
    if (written.some((e) => e.request)) lines.push('plan each request block: pixelriver wiki request --at "<its time>" --task "<task> — accept: <observable>" (lint\'s request-unplanned names them)');
  }
  const data = results.length === 1 ? { wiki: w.rel, dryRun, ...results[0] } : { wiki: w.rel, dryRun, transcripts: results };
  return { data, text: lines.join('\n') };
}

// ---------------------------------------------------------------------------------------------
// The owner's wiki edit requests (../wiki-edits.mts), and the link to a wiki page in the owner's Home page

/** How long `wiki edits wait` waits unless --timeout says otherwise (as long as pixelriver play wait), and how often it looks. */
const EDITS_WAIT_MS = 60 * 60 * 1000;
const EDITS_POLL_MS = 500;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** A request's status as the owner's page says it (wiki-ask.page.mjs STATUS: withdrawn is "Taken back" there). */
const EDIT_STATUS_WORDS: Readonly<Record<EditRecord['status'], string>> = Object.freeze({ sent: 'sent', seen: 'seen', working: 'working', fixed: 'fixed', wontfix: "won't fix", question: 'question', withdrawn: 'taken back' });
/** The statuses of a request still open: the agent has more to do or to say on it. */
const OPEN_EDIT: ReadonlySet<string> = new Set(['sent', 'seen', 'working', 'question']);
/** What a request asks for, as a list line says it before the page. */
const EDIT_KIND_WORDS: Readonly<Record<EditRecord['kind'], string>> = Object.freeze({ change: 'change', add: 'add to', remove: 'remove from', ask: 'question about' });

/** Refuse a flag a subcommand does not take: `values` take a value, `booleans` none (--json, --cwd and --help: every command's). */
function onlyFlags(flags: Ctx['flags'], label: string, { values = [], booleans = [] }: { values?: readonly string[]; booleans?: readonly string[] }) {
  for (const [name, value] of Object.entries(flags)) {
    if (name === 'json' || name === 'cwd' || name === 'help') continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
    } else if (values.includes(name)) {
      if (typeof value !== 'string' || !value.trim()) usage(`--${name} needs a value`);
    } else {
      const takes = [...values, ...booleans].map((f) => `--${f}`);
      usage(`${label} does not take --${clip(name, 40)}${takes.length ? ` (it takes ${takes.join(', ')} and --json)` : ' (only --json)'}`);
    }
  }
}

/** A request as --json gives it: what the owner asked and where, its picture (a project path), the thread and the status. */
const editData = (r: EditRecord) => ({
  n: r.n, status: r.status, kind: r.kind, page: r.page, pageTitle: r.pageTitle, section: r.section, quote: r.quote, words: r.words,
  items: r.items, subject: r.subject, picture: r.marked ?? r.frame, sentAt: r.sentAt, answers: r.answers, thread: r.thread,
  delivered: r.delivered?.at ?? null, ...(r.withdrawnAt ? { withdrawnAt: r.withdrawnAt } : {}),
});

/**
 * `pixelriver wiki edits [--all]`, `wiki edits wait [--timeout <minutes>]`, `wiki edits reply <n> --status <status>
 * [--say "<words>"]`: the requests the owner sends from the wiki in their Home page.
 */
async function runEdits(ctx: Ctx): Promise<CommandResult> {
  const [sub, ...rest] = ctx.argv;
  if (sub === 'wait') return runEditsWait({ ...ctx, argv: rest });
  if (sub === 'reply') return runEditsReply({ ...ctx, argv: rest });
  if (sub !== undefined) usage(`"${clip(sub, 40)}" is no pixelriver wiki edits subcommand: wiki edits [--all] lists the owner's requests, wiki edits wait hands the new ones over, wiki edits reply <n> --status <status> answers one`);
  return runEditsList(ctx);
}

/** The status column of a `wiki edits` line: as wide as its longest word ("taken back"). */
const EDIT_STATUS_WIDTH = 10;

/**
 * One request as `wiki edits` lists it: `  4  sent       change pixelriver/wiki/design/core-loop.md, section "Combat":
 * "Make the dash…" [picture]  → "your last words"`. One the owner took back after a hand-over gave it to the agent says so.
 */
function editLine(r: EditRecord, wikiRel: string, quoted: (s: unknown, max?: number) => string) {
  const where = r.page ? `${wikiRel}/${r.page}` : 'the wiki as a whole';
  const first = r.words || r.items.find((it) => it.text)?.text || r.quote || '';
  const said = [...r.thread].reverse().find((m) => m.say)?.say;
  const section = r.section ? `, section ${quoted(r.section, 60)}` : '';
  const held = r.late ? '  (after a hand-over gave it to you)' : '';
  return `  ${String(r.n).padStart(3)}  ${EDIT_STATUS_WORDS[r.status].padEnd(EDIT_STATUS_WIDTH)} ${EDIT_KIND_WORDS[r.kind]} ${where}${section}: ${first ? quoted(first, 80) : '(marks on a picture)'}${r.marked ?? r.frame ? ' [picture]' : ''}${said ? `  → ${quoted(said, 60)}` : ''}${held}`;
}

/** A damaged request as `wiki edits` lists it, in the requests' columns: `  5  damaged    .pixelriver/wiki-edits/5/: <what is wrong>`. */
const damagedLine = (d: DamagedEdit) => `  ${String(d.n).padStart(3)}  ${'damaged'.padEnd(EDIT_STATUS_WIDTH)} ${d.folder}: ${d.problem}`;
/** How many damaged requests `wiki edits` names one by one; --json names every one. */
const DAMAGED_SHOWN = 10;

/**
 * `pixelriver wiki edits [--all]`: the owner's requests, the open ones first (by number), then the closed ones newest first;
 * how many wait for a hand-over, and apart from them how many take-backs the next hand-over tells (`takenBackUntold`). One
 * the owner took back is listed with --all, or without it when a hand-over had given it to the agent (it may be at work
 * on it). The requests whose request.json no longer reads are named with what is wrong and their folder (`damaged`): no
 * wait hands them over. Read-only: listing marks nothing seen, and no take-back told.
 */
async function runEditsList(ctx: Ctx): Promise<CommandResult> {
  onlyFlags(ctx.flags, 'pixelriver wiki edits', { booleans: ['all'] });
  const w = editsWiki(ctx.cwd);
  const [{ OWNER_TEXT_LINE, listEditRequests, takeBackUntold }, { quoted }, { damagedEdits, damagedNumbers }] = await Promise.all([import('../wiki-edits.mts'), import('../play.mts'), import('../hooks/edit-requests.mts')]);
  const all = ctx.flags.all === true;
  const every = listEditRequests(w.root, { withdrawn: true });
  const damaged = await damagedEdits(w.root, every);
  const recs = all ? every : every.filter((r) => !r.withdrawnAt || r.late);
  const withdrawn = every.filter((r) => r.withdrawnAt).length;
  const unlisted = every.length - recs.length;
  const waiting = recs.filter((r) => r.status === 'sent').length;
  // taken back after a hand-over gave it, the agent not told yet: the next hand-over tells it (it asks nothing, so it is
  // counted apart from the requests that wait); --all lists the same ones, so the count is the same with it
  const untold = recs.filter(takeBackUntold).length;
  const open = recs.filter((r) => OPEN_EDIT.has(r.status));
  const closed = recs.filter((r) => !OPEN_EDIT.has(r.status)).reverse();
  const hidden = unlisted ? `; ${unlisted} taken back before any hand-over: --all lists ${unlisted === 1 ? 'it' : 'them'}` : '';
  const handOver = [waiting ? `${waiting} ${waiting === 1 ? 'waits' : 'wait'} for a hand-over` : '', untold ? `${untold} taken back that the next hand-over tells you of` : ''].filter(Boolean).map((s) => `, ${s}`).join('');
  const data = { wiki: w.rel, requests: recs.map(editData), open: open.length, waiting, takenBackUntold: untold, withdrawn, ...(damaged.length ? { damaged } : {}), ...(w.missing ? { missing: true } : {}) };
  const noWikiLine = w.missing ? [`no wiki at ${w.rel} yet: ${START_WIKI}`] : [];
  if (!recs.length && !damaged.length) return { data, text: [`no wiki edit requests from the owner${hidden} (they send them from any page of the wiki in their Home page; pixelriver wiki open prints its link line)`, ...noWikiLine].join('\n') };
  const one = damaged.length === 1;
  const damagedBlock = damaged.length
    ? [
      ...damaged.slice(0, DAMAGED_SHOWN).map(damagedLine),
      ...(damaged.length > DAMAGED_SHOWN ? [`  … ${count(damaged.length - DAMAGED_SHOWN, 'more damaged request')}: --json names every one`] : []),
      `damaged: no wait hands ${one ? 'it' : 'them'} over. Tell the owner ${damagedNumbers(damaged)} ${one ? 'was' : 'were'} lost, so they can send ${one ? 'it' : 'them'} again from the wiki (what is left of ${one ? 'it' : 'each'} is in its folder)`,
    ]
    : [];
  const broken = damaged.length ? `; ${damaged.length} damaged` : '';
  const lines = recs.length
    ? [`wiki edit requests from the owner: ${recs.length} (${open.length} open${handOver}${hidden}${broken})`, OWNER_TEXT_LINE]
    : [`wiki edit requests from the owner: none that read${hidden}${broken}`];
  let room = AGENT_OUTPUT_BUDGET - LIST_RESERVE - lines.join('\n').length - damagedBlock.join('\n').length - 1;
  let shown = 0;
  for (const r of [...open, ...closed]) {
    const line = editLine(r, w.rel, quoted);
    if (line.length + 1 > room) break;
    room -= line.length + 1;
    lines.push(line);
    shown += 1;
  }
  if (shown < recs.length) lines.push(`  … ${count(recs.length - shown, 'more request')} not shown (the text stops near ${AGENT_OUTPUT_BUDGET} characters); --json lists every one`);
  lines.push(...damagedBlock, ...noWikiLine);
  if (waiting || untold) {
    const hands = waiting ? `hands ${waiting === 1 ? 'the new one' : `the ${waiting} new ones`} over in full and marks ${waiting === 1 ? 'it' : 'them'} seen on the owner's page` : '';
    const tells = untold ? `tells you of ${untold === 1 ? 'the one' : `the ${untold}`} taken back (leave ${untold === 1 ? 'it' : 'them'}: nothing is asked any more)` : '';
    lines.push(`next: pixelriver turn wait ${[hands, tells].filter(Boolean).join(', and ')}`);
  } else if (open.length) lines.push('next: pixelriver wiki edits reply <n> --status working|fixed|wontfix|question [--say "<words for the owner>"] answers one on the owner\'s page');
  return { data, text: lines.join('\n') };
}

/** --timeout of `wiki edits wait`: a whole number of minutes, or a duration as the other waits take it (30s, 10m, 2h). */
async function editsTimeout(value: string | boolean | undefined) {
  if (value === undefined) return EDITS_WAIT_MS;
  const { parseDuration } = await import('../services/pages.mts');
  const text = typeof value === 'string' ? value.trim() : '';
  try {
    return parseDuration(/^\d+$/.test(text) ? `${text}m` : text);
  } catch {
    return usage('--timeout takes minutes (30) or a duration (30s, 10m, 2h)');
  }
}

/**
 * What a hand-over says of the requests whose request.json no longer reads (they are not handed over: the agent tells
 * the owner): each one's number, folder and what is wrong, the first five, then how many more.
 */
function damagedHandOver(d: readonly DamagedEdit[], damagedText: (d: DamagedEdit) => string) {
  if (d.length === 1) return `Wiki ${damagedText(d[0])}. It no longer reads, so it is not handed over: if you have not told the owner yet, tell them it was lost, so they can send it again from the wiki.`;
  const more = d.length - 5;
  return `${d.length} wiki requests no longer read, so they are not handed over: ${d.slice(0, 5).map(damagedText).join('; ')}${more > 0 ? `; and ${more} more (pixelriver wiki edits names every one)` : ''}. If you have not told the owner yet, tell them these were lost, so they can send them again from the wiki.`;
}

/**
 * `pixelriver wiki edits wait [--timeout <minutes>]`: block until the owner sends a request (or answers a question the
 * agent asked on one), then print every one no hand-over covered and mark them delivered (the owner's page shows them
 * seen). A request whose request.json no longer reads is never handed over nor waited on: what it returns names it.
 * Exit 1 when the time runs out with none.
 */
async function runEditsWait(ctx: Ctx): Promise<CommandResult> {
  onlyFlags(ctx.flags, 'pixelriver wiki edits wait', { values: ['timeout'] });
  if (ctx.argv.length) usage('pixelriver wiki edits wait takes no arguments (--timeout <minutes>: how long it waits; default 60)');
  const timeoutMs = await editsTimeout(ctx.flags.timeout);
  const w = editsWiki(ctx.cwd);
  const env = ctx.env ?? process.env;
  const [store, { touchHome }, { startListening }, { damagedEdits, damagedNumbers, damagedText }] = await Promise.all([import('../wiki-edits.mts'), import('../home-link.mts'), import('../listening.mts'), import('../hooks/edit-requests.mts')]);
  const { OWNER_TEXT_LINE, WIKI_EDITS_DIR, editHandOverText, readEditRequest, undeliveredEdits } = store;
  const markEditsDelivered = ctx.deps?.markEditsDelivered ?? store.markEditsDelivered;
  const deadline = Date.now() + timeoutMs;
  // while it waits it listens for the owner's wiki requests (listening.mts): only these, so Home and the Stop hook still
  // want pixelriver turn wait for the rest of what Home holds
  const listen = startListening(w.root, 'wiki edits wait', ['wiki']);
  try {
    for (;;) {
      listen.beat();
      // a command for the game keeps its Home page up while the owner may still be writing there
      touchHome(w.root, { env });
      const recs = undeliveredEdits(w.root);
      if (recs.length) {
        // the requests the store reads as nothing are named beside the hand-over: never handed over, counted or marked
        const damaged = await damagedEdits(w.root);
        const damagedSaid = damaged.length ? damagedHandOver(damaged, damagedText) : '';
        // the text is made before any request is marked delivered: what the owner's page shows as seen, the agent was given
        const { handed, text, cut } = handOverWithin(recs, (list) => editHandOverText(list, { wikiRel: w.rel }), damagedSaid.length + 1);
        // a request the owner took back as this hand-over gave it comes back (the store marks the agent told): said here
        const crossed = markEditsDelivered(w.root, handed).map((r) => r.n);
        const left = recs.length - handed.length;
        const lines = [text];
        if (w.missing) lines.push(`There is no wiki at ${w.rel} yet: ${START_WIKI}, then answer each request in it.`);
        if (cut !== null) lines.push(`Wiki request ${handed[0].n} is longer than one hand-over shows: each point and answer is cut to ${cut} characters; the whole request is in ${toPosix(path.join(WIKI_EDITS_DIR, String(handed[0].n), 'request.json'))} (pixelriver wiki edits --json gives it too).`);
        if (left) lines.push(`${count(left, 'more request')} from the owner still ${left === 1 ? 'waits' : 'wait'}: this hand-over stops near ${AGENT_OUTPUT_BUDGET} characters, and the next pixelriver turn wait hands ${left === 1 ? 'it' : 'them'} over.`);
        if (crossed.length) {
          const one = crossed.length === 1;
          lines.push(`The owner took wiki ${one ? 'request' : 'requests'} ${crossed.join(', ')} back as this hand-over gave ${one ? 'it' : 'them'} to you: leave ${one ? 'it' : 'them'} (nothing is asked any more; pixelriver wiki edits reply refuses ${one ? 'it' : 'them'}).`);
        }
        if (damagedSaid) lines.push(damagedSaid);
        // each as the owner's page now shows it (seen, or taken back)
        const requests = handed.map((r) => ({ ...editData(readEditRequest(w.root, r.n) ?? r), newAnswers: r.delivered ? r.answers.slice(r.delivered.answers).map((a) => a.text) : [] }));
        // what it carried: new requests, answers to the agent's questions, and take-backs of requests the agent had
        const takenBack = handed.filter((r) => r.withdrawnAt).length;
        const fresh = handed.filter((r) => !r.withdrawnAt && !r.delivered).length;
        return { data: { wiki: w.rel, state: 'requests', notice: OWNER_TEXT_LINE, requests, fresh, answered: handed.length - fresh - takenBack, takenBack, left, ...(crossed.length ? { crossed } : {}), ...(damaged.length ? { damaged } : {}), ...(w.missing ? { missing: true } : {}) }, text: lines.join('\n') };
      }
      if (Date.now() >= deadline) {
        const damaged = await damagedEdits(w.root);
        const broken = damaged.length ? ` Wiki ${damagedNumbers(damaged)} no longer ${damaged.length === 1 ? 'reads' : 'read'}: pixelriver wiki edits says what is wrong.` : '';
        return { data: { wiki: w.rel, state: 'pending', requests: [], ...(damaged.length ? { damaged } : {}) }, text: `Wiki edit requests: none from the owner yet. This wait hears wiki edit requests alone, so keep pixelriver turn wait running instead (in the background): it hands them over too, with everything else the owner does in Home, and it is the wait the Stop hook asks for while Home is open.${broken}`, exitCode: 1 };
      }
      await sleep(Math.min(EDITS_POLL_MS, Math.max(1, deadline - Date.now())));
    }
  } finally {
    listen.stop();
  }
}

/** Room a wiki hand-over leaves under AGENT_OUTPUT_BUDGET for its own last lines and what turn wait prints around it. */
const HAND_OVER_RESERVE = 2000;
/** A request too long for one hand-over has each point and answer cut to this many characters, halving down to the floor. */
const CUT_FIRST = 1000;
const CUT_FLOOR = 60;

/**
 * What one hand-over gives the agent of `recs` (oldest first): the requests while `textOf` stays within
 * AGENT_OUTPUT_BUDGET less HAND_OVER_RESERVE and `besides` (the characters of what is said beside them), at least one
 * (the others wait for the next hand-over). A first request too long on its own (up to 30 points and 30 answers of 2000
 * characters each) has the words of each point and answer cut, halving from CUT_FIRST until it fits; `cut` is how far,
 * null when nothing was cut.
 */
function handOverWithin(recs: readonly EditRecord[], textOf: (list: readonly EditRecord[]) => string, besides = 0): { handed: EditRecord[]; text: string; cut: number | null } {
  const room = AGENT_OUTPUT_BUDGET - HAND_OVER_RESERVE - besides;
  let handed = recs.slice(0, 1);
  let text = textOf(handed);
  for (let k = 2; k <= recs.length && text.length <= room; k++) {
    const more = textOf(recs.slice(0, k));
    if (more.length > room) break;
    handed = recs.slice(0, k);
    text = more;
  }
  if (text.length <= room) return { handed, text, cut: null };
  const [first] = handed;
  for (let max = CUT_FIRST; ; max = Math.floor(max / 2)) {
    const shorter = { ...first, items: first.items.map((it) => ({ ...it, text: clip(it.text, max) })), answers: first.answers.map((a) => ({ ...a, text: clip(a.text, max) })) };
    text = textOf([shorter]);
    // the store's limits make the floor fit: 4000 words, a 600 quote, 30 points and 30 answers of CUT_FLOOR
    if (text.length <= room || max / 2 < CUT_FLOOR) return { handed, text, cut: max };
  }
}

/** `pixelriver wiki edits reply <n> --status working|fixed|wontfix|question [--say "<words>"]`: shown on the owner's page. */
async function runEditsReply(ctx: Ctx): Promise<CommandResult> {
  onlyFlags(ctx.flags, 'pixelriver wiki edits reply', { values: ['status', 'say'] });
  const form = 'pixelriver wiki edits reply <n> --status working|fixed|wontfix|question [--say "<words for the owner>"]';
  const [nArg, ...extra] = ctx.argv;
  if (nArg === undefined || extra.length) usage(`Usage: ${form}`);
  const n = /^\d{1,4}$/.test(nArg) ? Number(nArg) : 0;
  if (n < 1) usage(`"${clip(nArg, 20)}" is no request number (pixelriver wiki edits lists them): ${form}`);
  const status = typeof ctx.flags.status === 'string' ? ctx.flags.status : undefined;
  const say = typeof ctx.flags.say === 'string' ? ctx.flags.say : undefined;
  const [{ editHandOverText, readEditRequest, writeEditReply }, { REPLY_STATUSES, quoted }, { damagedEdit, damagedText }] = await Promise.all([import('../wiki-edits.mts'), import('../play.mts'), import('../hooks/edit-requests.mts')]);
  if (status !== undefined && !REPLY_STATUSES.includes(status)) usage(`--status is one of ${REPLY_STATUSES.join(', ')}`);
  if (status === undefined && say === undefined) usage(`a reply needs --status, --say or both: ${form}`);
  const w = editsWiki(ctx.cwd);
  // a reply to a request no hand-over gave marks it delivered (writeEditReply): no wait hands it over after this one, so
  // this reply prints it in full, as a hand-over would (`wiki edits` shows only the start of the words)
  const before = readEditRequest(w.root, n);
  // a request that is there but no longer reads is said as what it is, not as none numbered n (the store's refusal)
  const damaged = before ? null : await damagedEdit(w.root, n);
  if (damaged) fail(`wiki ${damagedText(damaged)}; it no longer reads, so no reply can be written on it`, 1, { error: { code: 'wiki-edit-damaged', fix: 'tell the owner it was lost, so they can send it again from the wiki' } });
  // one the owner took back is refused by writeEditReply, which says whether the agent had it (and counts the agent told)
  const unhanded = before && !before.withdrawnAt && !before.delivered ? before : null;
  const message = writeEditReply(w.root, n, { status, say });
  // writeEditReply (above) threw unless readEditRequest found request n
  const rec = readEditRequest(w.root, n)!;
  const where = rec.page ? `${w.rel}/${rec.page}` : 'the wiki as a whole';
  const next = unhanded
    ? '' // the hand-over text below ends with what to do next
    : rec.status === 'sent'
      ? ' The owner answered on the page since your last hand-over: pixelriver turn wait hands that over.'
      : message.status === 'working'
        ? ` Next: make the change by the wiki skill's rules, then pixelriver wiki edits reply ${n} --status fixed --say "<what changed>" (or wontfix or question, with why).`
        : message.status === 'question' ? ' The owner answers on the page; pixelriver turn wait hands the answer over.' : '';
  const lines = [`Added to wiki request ${n} (${where}): the owner's page shows "${EDIT_STATUS_WORDS[rec.status]}"${message.say ? ` and your words: ${quoted(message.say, 200)}` : ''}.${next}`];
  if (unhanded) lines.push(`No hand-over had given you request ${n} before this reply, so here it is in full:`, editHandOverText([unhanded], { wikiRel: w.rel }));
  if (unhanded && w.missing) lines.push(`There is no wiki at ${w.rel} yet: ${START_WIKI}, then answer the request in it.`);
  return {
    data: { wiki: w.rel, n, page: rec.page, status: rec.status, reply: message, ...(unhanded ? { handedOver: editData(unhanded) } : {}) },
    text: lines.join('\n'),
  };
}

/** A place in the wiki as `pixelriver wiki open` names it: its route in Home, the page or folder, and the link's words. */
type WikiPlace = { to: string; page: string | null; dir: string | null; anchor: string | null; label: string; what: string };

/** The names of `parts` as the wiki's files are written (the exact name first, else one that differs only in case), or null. */
function realNames(dir: string, parts: readonly string[]): string[] | null {
  const out: string[] = [];
  let at = dir;
  for (const p of parts) {
    let names: string[];
    try {
      names = readdirSync(at);
    } catch {
      return null;
    }
    const hit = names.includes(p) ? p : names.find((name) => name.toLowerCase() === p.toLowerCase());
    if (hit === undefined) return null;
    out.push(hit);
    at = path.join(at, hit);
  }
  return out;
}

/** Is `file` (an existing path) inside the wiki folder once links are followed? */
function insideWiki(wikiRoot: string, file: string) {
  try {
    const base = realpathSync(wikiRoot);
    const real = realpathSync(file);
    return real === base || real.startsWith(base.endsWith(path.sep) ? base : `${base}${path.sep}`);
  } catch {
    return false;
  }
}

/** What is at `p`: a file, a folder, or nothing that reads (a link to nowhere). */
function entryKind(p: string): 'file' | 'dir' | null {
  try {
    const st = statSync(p);
    return st.isFile() ? 'file' : st.isDirectory() ? 'dir' : null;
  } catch {
    return null;
  }
}

/** A title as words of a link line: no bracket, emphasis or line break that would end the link. */
const linkWords = (s: string) => clip(s.replace(/[[\]\\*_`]+/g, ' '), 60);

/**
 * The place a `pixelriver wiki open` argument names: nothing (the front page); a page (`design/core-loop`, with or without
 * .md, or the project path `pixelriver/wiki/design/core-loop.md`), optionally `#<heading anchor>` after it; a folder
 * (`design/`, or a folder's index.md: Home shows a folder's pages, never its index). A name in another case finds the
 * file as it is written. Refused (exit 1) when no such page or folder is in the wiki or the path leaves it.
 */
function wikiPlace(w: Wiki, arg: string | undefined): WikiPlace {
  let s = String(arg ?? '').trim().replace(/\\/g, '/');
  const hash = s.indexOf('#');
  const anchor = hash >= 0 ? s.slice(hash + 1).trim() : null;
  if (hash >= 0) s = s.slice(0, hash).trim();
  if (anchor !== null && !/^[\p{L}\p{N}_-]{1,120}$/u.test(anchor)) usage(`#${clip(anchor, 40)} is no heading anchor (a heading's words in lower case, joined by dashes: design/core-loop#first-30-seconds)`);
  s = s.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
  const prefix = w.rel === '.' ? '' : `${w.rel}/`;
  if (prefix && s.toLowerCase().startsWith(prefix.toLowerCase())) s = s.slice(prefix.length);
  else if (prefix && s.toLowerCase() === w.rel.toLowerCase()) s = '';
  const parts = s.split('/').filter(Boolean);
  const missing = (why: string): never => {
    let near: string | null = null;
    try {
      near = parts.length ? search(w.wikiRoot, parts.join(' ').replace(/\.md$/i, ''), { limit: 1 })[0]?.path ?? null : null;
    } catch {
      near = null; // no suggestion
    }
    return fail(why, 1, { error: { code: 'wiki-page-missing', fix: near ? `pixelriver wiki open ${near.replace(/\.md$/, '')} (the nearest page by its words; pixelriver wiki search <words> finds others)` : 'pixelriver wiki search <words> finds a page; pixelriver wiki open alone opens the front page' } });
  };
  if (/^[A-Za-z]:/.test(s) || parts.some((p) => p === '..' || p === '.' || p.startsWith('.') || /[\0-\x1f]/.test(p))) missing(`"${clip(arg, 80)}" is not in ${w.rel}: pixelriver wiki open takes a page or folder inside the wiki`);
  if (!parts.length) {
    if (anchor !== null) usage('#<heading> goes after a page: pixelriver wiki open design/core-loop#<heading>');
    return { to: '/wiki/', page: null, dir: '', anchor: null, label: 'Open the wiki', what: "the wiki's front page" };
  }
  const folderOnly = s.endsWith('/');
  const last = parts[parts.length - 1];
  const asPage = folderOnly ? null : realNames(w.wikiRoot, [...parts.slice(0, -1), /\.md$/i.test(last) ? last : `${last}.md`]);
  const pageFile = asPage ? path.join(w.wikiRoot, ...asPage) : null;
  if (asPage && pageFile && entryKind(pageFile) === 'file' && insideWiki(w.wikiRoot, pageFile)) {
    const page = asPage.join('/');
    if (/^index\.md$/i.test(asPage[asPage.length - 1])) {
      const dir = asPage.slice(0, -1).join('/');
      if (anchor !== null) usage('#<heading> goes after a page, not a folder\'s index');
      return dir
        ? { to: `/wiki/${dir}/`, page: null, dir, anchor: null, label: `Open the ${linkWords(dir)}/ pages in the wiki`, what: `the pages of ${w.rel}/${dir}/` }
        : { to: '/wiki/', page: null, dir: '', anchor: null, label: 'Open the wiki', what: "the wiki's front page" };
    }
    let title = '';
    try {
      const t: unknown = readWikiPage(w.wikiRoot, page)?.data?.title;
      title = typeof t === 'string' ? t : '';
    } catch {
      title = ''; // a page whose frontmatter does not read: its file name names it
    }
    const name = linkWords(title) || path.posix.basename(page, path.posix.extname(page)).replace(/[-_]+/g, ' ');
    // the viewer's addresses drop only a lowercase .md (its pageHref): Notes.MD keeps its own, which the viewer reads as is
    return { to: `/wiki/${page.replace(/\.md$/, '')}${anchor ? `#${anchor}` : ''}`, page, dir: null, anchor, label: `Open ${name} in the wiki`, what: `${w.rel}/${page}${title ? ` (${clip(title, 80)})` : ''}${anchor ? ` at #${anchor}` : ''}` };
  }
  const asDir = realNames(w.wikiRoot, parts);
  const dirPath = asDir ? path.join(w.wikiRoot, ...asDir) : null;
  if (asDir && dirPath && entryKind(dirPath) === 'dir' && insideWiki(w.wikiRoot, dirPath)) {
    if (anchor !== null) usage('#<heading> goes after a page, not a folder');
    const dir = asDir.join('/');
    return { to: `/wiki/${dir}/`, page: null, dir, anchor: null, label: `Open the ${linkWords(dir)}/ pages in the wiki`, what: `the pages of ${w.rel}/${dir}/` };
  }
  return missing(`there is no page or folder "${clip(arg, 80)}" in ${w.rel}`);
}

/**
 * `pixelriver wiki open [<page>] [--no-browser]`: the link line to a wiki page (or folder, or the front page) in the
 * owner's Home page, where they read the wiki and send edit requests. Which link: home-link.mts ownerLink, as
 * `pixelriver home` prints it.
 */
async function runOpen(ctx: Ctx): Promise<CommandResult> {
  onlyFlags(ctx.flags, 'pixelriver wiki open', { booleans: ['browser'] });
  if (ctx.argv.length > 1) usage('pixelriver wiki open takes at most one page (pixelriver wiki open design/core-loop; a folder ends in /; #<heading> after a page)');
  const root = nearestProjectRoot(ctx.cwd);
  if (!root) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  const w = resolveWiki(root);
  const place = wikiPlace(w, ctx.argv[0]);
  const env = ctx.env ?? process.env;
  const browser = ctx.flags.browser !== false;
  const [links, { pixelriverHome }, { homeLinkLine }] = await Promise.all([import('../home-link.mts'), import('../services/home.mts'), import('./home.mts')]);
  const link = await (ctx.deps?.ownerLink ?? links.ownerLink)(w.root, { to: place.to, home: pixelriverHome(env), env, browser, deps: ctx.deps ?? {} });
  const how = !link.tokened
    ? 'Home is open in a tab: this link shows it there'
    : link.opened
      ? 'Home started and opened in the default browser'
      : browser
        ? 'Home started; the default browser did not open it here: give the owner the link'
        : 'Home started; no browser was opened: give the owner the link';
  const line = homeLinkLine(link.url, place.label);
  // a link the owner gets only from this message: no tab shows Home until they follow it after this turn, and a plain
  // turn wait with nothing waiting and no tab open ends at once; --only wiki waits for the requests all the same
  const linkOnly = link.tokened && !link.opened;
  const wait = linkOnly
    ? 'pixelriver turn wait --only wiki, running in the background, hands those over. It waits though no Home tab is open yet (a plain pixelriver turn wait ends at once until the owner follows the link).'
    : 'pixelriver turn wait, running in the background, hands those over.';
  const text = [
    `wiki: ${how}`,
    `It shows ${place.what} in the owner's Home page. From any page they can send you an edit request (on a section, a quote or a marked-up picture): ${wait}`,
    'link line (the last line of your message, alone, bold):',
    line,
  ].join('\n');
  return { data: { url: link.url, tokened: link.tokened, opened: link.opened, linkLine: line, to: place.to, page: place.page, dir: place.dir, anchor: place.anchor, wait: linkOnly ? 'pixelriver turn wait --only wiki' : 'pixelriver turn wait' }, text };
}
