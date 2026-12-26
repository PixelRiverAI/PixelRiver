// `pixelriver scenario run … --commit -m "<message>"`: the commit is the gate's own next step, taken only when the run is
// green. A chain such as `pixelriver scenario run --all | tail -2 && git commit …` has the exit code of tail, not of the
// run, so it commits over a FAIL. git runs without a shell, from PATH folders outside the project, with the message on
// stdin (`git commit -F -`), in the project root.
//
// A run that is not green only because scenarios ran out of time saw nothing wrong: such a commit goes in as a checkpoint
// that lists them as not proven (checkpointOf), unless it closes a milestone or the game is at Finishing. A run that saw
// anything wrong commits nothing.
//
// Before the run, the wiki check (wikiPrecheck) reads the commit against the wiki. It warns, and never refuses over a
// record: a record that is behind says nothing of the game, and no gate rewrites one by itself. A staged constant whose
// feel row says another number is a warning with its one-line fix. Wiki pages that own staged files and are unchanged
// since the last M commit are a note, and a warning on an "M<n>" commit and at Finishing. An "M<n>" commit while M<n>
// has open tasks and an empty learnings log from M2 on are warnings. A picture, sound or model whose record no longer
// fits it (recipes/stale-records.mts) is a note with the one command that records it again. The one refusal is an M2+ commit while the asset
// pipeline has not started. A reason that clears a warning (--wiki-unchanged, --no-learnings) goes into the commit as a
// trailer that the gate reads back: a page kept with a reason stays cleared until the next M commit, and at Finishing
// one No-learnings reason covers the commits after it (an M commit asks again). Every attempt's checks go to
// .pixelriver/gate/checks.jsonl, so how often each fires and what clears it can be measured.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliError, usage } from './output.mts';
import { runProcess } from './proc.mts';
import { GIT_GUARD, findGit } from './git-exec.mts';
import { GIT_MAX_CAPTURE, completeOutput, emptyTreeOf, gitCommit, gitSays } from './git-tree.mts';
import { normalizeText, parseFrontmatter } from './frontmatter.mts';
import { toPosix } from './paths.mts';
import { readProject } from './project.mts';
import { assetPipeline, pipelineText } from './asset-pipeline.mts';
import type { BundlePage } from './wiki.mts';
import { CHECKBOX_RE, CODE_FILE_RE, appendLog, loadBundle, projectStage, readWikiPage, wikiRootFor } from './wiki.mts';
import { codeConstants, commentsBlanked, definitionsIn, feelRows, rowValues, sameNumber } from './lint-drift.mts';
import { RANK, WATCHED, ownerIndex, wikiHealth, wikiOwners } from './wiki-owners.mts';
import { clip, computeProgress, planOutline } from './progress.mts';
import { refsIn } from './evidence.mts';

type Env = Record<string, string | undefined>;

/** A pre-commit hook may run the whole gate again: allow it the time. */
const GIT_TIMEOUT_MS = 10 * 60_000;
/** The wiki check's read-only git calls. */
const READ_TIMEOUT_MS = 30_000;

/**
 * The absolute path of git on PATH, never one inside the project or a work tree that holds it; null when there is
 * none. git-exec.mts findGit under the name this module's callers import.
 */
export { findGit as findGitBinary };

/**
 * A read-only git call whose stdout is read: the repository's fsmonitor command is never started (GIT_GUARD), and
 * past GIT_MAX_CAPTURE the call fails (git-tree.mts completeOutput).
 */
const gitRun = async (bin: string, args: string[], root: string, env: Env) => completeOutput(await runProcess({ cmd: bin, args: [...GIT_GUARD, ...args], cwd: root, env, timeoutMs: GIT_TIMEOUT_MS, maxCapture: GIT_MAX_CAPTURE }));

/** Staged paths outside the project (repository-relative), or null when git cannot list them (refuse then). */
async function stagedOutside(bin: string, root: string, env: Env) {
  // --no-relative: under diff.relative a relative listing would hide exactly the paths outside the project
  const r = await gitRun(bin, ['diff', '--cached', '--name-only', '-z', '--no-relative', '--', ':/', ':(exclude).'], root, env);
  return r.code === 0 ? r.stdout.split('\0').filter(Boolean) : null;
}

function outsideText(names: string[] | null) {
  if (names === null) return 'git could not list the staged changes outside the project, so the commit could take other work';
  const n = names.length;
  const shown = names.slice(0, 3).join(', ') + (n > 3 ? `, and ${n - 3} more` : '');
  return `${n} staged change${n === 1 ? '' : 's'} outside the project (${shown}) would go into the commit: unstage ${n === 1 ? 'it' : 'them'} (git restore --staged <path>) first`;
}

/**
 * Before the gate runs: git is there, the project is in a repository, and there is something of the project to commit
 * (staged changes; with `allTracked`, tracked edits too). Refused at once otherwise, so no gate run is wasted. A
 * repository whose top is above the project (a monorepo, or a home folder under git) is `scoped`: it must track some
 * of the project's files (else it is not the project's repository), and other staged work there is refused, since a
 * commit would take it (never the user's other uncommitted work).
 * Then the wiki check runs on the paths the commit would take (wikiPrecheck); its refusals are the caller's to print.
 * `staged` (the staged-snapshot gate): the commit takes that tree, not the index: the wiki check reads its paths and
 * blobs, so another track's staged file the tree leaves out is neither checked nor counted (tracks).
 *   the git binary; scoped: the repository's top is above the project; files: what the commit would take (null when
 *   git could not list it)
 */
export async function commitPrecheck({ root, allTracked = false, env = process.env, message = '', wikiUnchanged = null, noLearnings = null, staged = null }: {
    root: string; allTracked?: boolean; env?: Record<string, string | undefined>; message?: string;
    wikiUnchanged?: string | null; noLearnings?: string | null; staged?: StagedTree | null;
  }): Promise<{ bin: string; scoped: boolean; files: Array<{ path: string; status: string }> | null; wiki: WikiCheck }> {
  const bin = findGit(root, env);
  if (!bin) throw new CliError('--commit needs git on PATH (none found outside the project); the gate was not run', 1);
  const where = await gitRun(bin, ['rev-parse', '--show-toplevel', '--show-prefix'], root, env);
  if (where.code !== 0) throw new CliError(`--commit: ${root} is not in a git repository (git init there first); the gate was not run`, 1);
  const [top = '', prefix = ''] = where.stdout.split(/\r?\n/).map((l) => l.trim());
  const scoped = prefix !== '';
  if (scoped) {
    const tracked = await gitRun(bin, ['ls-files', '-z', '--', '.'], root, env);
    if (tracked.code !== 0) throw new CliError(`--commit: git ls-files failed: ${gitSays(tracked)}; the gate was not run`, 1);
    if (!tracked.stdout) {
      throw new CliError(
        `--commit: the project is not in its own git repository: ${top} is above it and tracks none of its files, so a commit there would take that repository's other work. git init in ${root} first (or git add the project's files there); the gate was not run`,
        1,
      );
    }
  }
  // exit 1: there are differences; 0: none; anything else: let git commit say what is wrong later
  let pending = (await gitRun(bin, ['diff', '--cached', '--quiet', '--', '.'], root, env)).code !== 0;
  if (!pending && allTracked) pending = (await gitRun(bin, ['diff', '--quiet', '--', '.'], root, env)).code !== 0;
  if (!pending) {
    throw new CliError(
      allTracked
        ? '--commit: nothing to commit (no staged change and no tracked file changed in the project); the gate was not run'
        : '--commit: nothing is staged: git add <paths> first (or pass --all-tracked to commit every tracked change, as git commit -a does); the gate was not run',
      1,
    );
  }
  if (scoped && !allTracked) {
    const outside = await stagedOutside(bin, root, env);
    if (outside === null || outside.length) throw new CliError(`--commit: ${outsideText(outside)}; the gate was not run`, 1);
  }
  const files = await commitFiles({ bin, root, env, allTracked, staged });
  const wiki = await wikiPrecheck({ bin, root, env, files: files ?? [], message, allTracked, wikiUnchanged, noLearnings, staged });
  if (files === null) wiki.notes.push('git could not list the paths this commit takes, so the wiki check saw none of them');
  return { bin, scoped, files, wiki };
}

/**
 * `git commit -F -` in the project root (`allTracked`: with `-a`, or scoped with `-- .` instead, so only the project's
 * tracked paths go in); the sha of the new commit. Scoped and staged-only, other staged work is checked again first
 * (the gate ran in between).
 */
export async function commitStaged({ bin, root, message, allTracked = false, scoped = false, env = process.env }: { bin: string; root: string; message: string; allTracked?: boolean; scoped?: boolean; env?: Env }): Promise<{ committed: true; sha: string } | { committed: false; error: string }> {
  if (scoped && !allTracked) {
    const outside = await stagedOutside(bin, root, env);
    if (outside === null || outside.length) return { committed: false, error: outsideText(outside) };
  }
  const which = allTracked ? (scoped ? ['--', '.'] : ['-a']) : [];
  const r = await gitCommit(bin, which, { cwd: root, env, input: message.endsWith('\n') ? message : `${message}\n`, timeoutMs: GIT_TIMEOUT_MS });
  if (r.code !== 0) return { committed: false, error: `git commit failed: ${gitSays(r)}` };
  const head = await gitRun(bin, ['rev-parse', 'HEAD'], root, env);
  const sha = head.stdout.trim();
  return /^[0-9a-f]{40,64}$/.test(sha) ? { committed: true, sha } : { committed: true, sha: '(unknown: git rev-parse HEAD failed)' };
}

// ------------------------------------------------------------------------------------------------- the wiki check

/** Each gate commit attempt's wiki checks, one JSON line per attempt (so a check is measured before its warning becomes a refusal). */
export const CHECKS_LOG = path.join('.pixelriver', 'gate', 'checks.jsonl');
/** Signals other commands record for the M gate with recordGateSignal: `tick-refused`, `force`. */
export const SIGNALS_LOG = path.join('.pixelriver', 'gate', 'signals.jsonl');
/** More staged code files than this is a bulk commit (an import, a move): the constant check is skipped with a note. */
export const MAX_DRIFT_FILES = 200;
/**
 * Pages that never count as the page owning a code file: the plan, the status and the records, whose citations are
 * evidence (the polish checklist, the scenario table), not a description of the code.
 */
const RECORD_PAGES = new Set(['plan.md', 'log.md', 'learnings.md', 'game.md', 'tech/verification.md', 'polish/juice.md']);

export type WikiCheck = { applies: boolean, stage: 'building'|'finishing', milestones: number[], recordsOnly: boolean,
  wikiRel: string|null, refusals: string[], warnings: string[], notes: string[],
  checks: Array<{ rule: string, level: 'refuse'|'warn'|'note', cleared?: 'flag'|'trailer', [extra: string]: unknown }>,
  drift: object[], unchanged: Array<{ page: string, files: string[] }>, trailers: string[], logLines: string[],
  base: { sha: string, subject: string, kind: 'milestone'|'first-code' }|null,
  signals: { since: string|null, red: number, refusedTicks: number, force: number, learnings: number|null, learningsNew: number|null }|null,
  health: { line: string, inbox: number, drift: number }|null };

/** A read-only git call of the wiki check (GIT_GUARD: the repository's fsmonitor command is never started; a short timeout). */
const gitRead = async (bin: string, args: string[], root: string, env: Env) => completeOutput(await runProcess({ cmd: bin, args: [...GIT_GUARD, ...args], cwd: root, env, timeoutMs: READ_TIMEOUT_MS, maxCapture: GIT_MAX_CAPTURE }));
const short = (sha: unknown) => String(sha ?? '').slice(0, 7);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const subjectOf = (message: unknown) => String(message ?? '').split(/\r?\n/)[0].trim();

/**
 * The milestones a commit message starts with: "M3: …" → [3], "M3-M5 …" → [3, 4, 5], "M3, M4 and M6: …" → [3, 4, 6];
 * [] for any other subject. An M commit's subject starts with "M<n>" (`git log --grep=^M[0-9]+` finds them).
 */
export function messageMilestones(message: string): number[] {
  const head = /^M\d{1,2}(?:\s*(?:(?:[-–—]|\bto\b)\s*M?|(?:[,/&+]|\band\b)\s*M)\d{1,2})*(?![\w])/.exec(subjectOf(message));
  if (!head) return [];
  const out = new Set<number>();
  let prev: number | null = null;
  let range = false;
  for (const t of head[0].matchAll(/M?(\d{1,2})|([-–—]|\bto\b)/g)) {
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
  return [...out].sort((a, b) => a - b);
}

/** A page name as given (`pixelriver/wiki/design/controls.md`, `/design/controls`, `design/controls.md`), wiki-relative. */
function wikiPageName(name: unknown, wikiRel: string) {
  let p = toPosix(String(name).trim()).replace(/^\.\//, '');
  if (wikiRel !== '.' && p.startsWith(`${wikiRel}/`)) p = p.slice(wikiRel.length + 1);
  p = p.replace(/^\/+/, '');
  return /\.md$/i.test(p) ? p : `${p}.md`;
}

/**
 * `--wiki-unchanged "<page|all>: <why>"` (several pages comma-separated): the pages, wiki-relative, or all, and the
 * reason. Null when not given; a usage error when it is not in that form.
 */
export function parseWikiUnchanged(raw: string | boolean | null | undefined, wikiRel: string = 'pixelriver/wiki'): { raw: string; all: boolean; pages: string[]; why: string } | null {
  if (raw === undefined || raw === null || raw === false) return null;
  const w = readWaiver(raw, wikiRel);
  if (!w) usage('--wiki-unchanged needs "<page|all>: <why>", e.g. --wiki-unchanged "design/controls.md: only a variable was renamed" (recorded in the commit and log.md)');
  return w;
}

/** "<page|all>[, <page>…]: <why>" read as parseWikiUnchanged reads it; null when it is not in that form. */
function readWaiver(raw: unknown, wikiRel: string) {
  const m = typeof raw === 'string' ? /^\s*([^:]+?)\s*:\s*(\S[\s\S]*)$/.exec(raw) : null;
  const why = m ? m[2].replace(/\s+/g, ' ').trim() : '';
  if (!m || why.length < 3) return null;
  const names = m[1].split(/\s*,\s*/).filter(Boolean);
  const all = names.some((n) => n.toLowerCase() === 'all');
  const pages = all ? [] : [...new Set(names.map((n) => wikiPageName(n, wikiRel)))];
  return { raw: `${all ? 'all' : pages.join(', ')}: ${why}`, all, pages, why };
}

/**
 * The tree a staged-snapshot gate commits (git-tree.mts): its id and the HEAD it was taken on (null: unborn).
 */
export type StagedTree = { tree: string, head: string|null };

/** The staged side of a path for git cat-file: the gated tree's blob (`<tree>:./path`), else the index's (`:./path`). */
const stagedSpec = (staged: StagedTree | null, p: string) => (staged?.tree ? `${staged.tree}:./${p}` : `:./${p}`);

/**
 * The project's paths a commit would take, project-relative: what is staged, plus with `allTracked` the tracked edits
 * (git commit -a takes those); with `staged`, what that tree changes against its HEAD. Null when git cannot list them.
 */
export async function commitFiles({ bin, root, env = process.env, allTracked = false, staged: gated = null }: { bin: string; root: string; env?: Record<string, string | undefined>; allTracked?: boolean; staged?: StagedTree | null }): Promise<Array<{ path: string; status: string }> | null> {
  const list = async (args: string[]) => {
    const r = await gitRead(bin, ['diff', ...args, '--name-status', '-z', '--no-color', '--no-renames', '--relative', '--', '.'], root, env);
    if (r.code !== 0) return null;
    const t = r.stdout.split('\0');
    const out = [];
    for (let i = 0; i + 1 < t.length; i += 2) if (t[i] && t[i + 1]) out.push({ status: t[i][0], path: t[i + 1] });
    return out;
  };
  // an unborn branch's staged tree is compared with the empty tree (sha1 or sha256, as the repository's)
  const base = gated?.tree ? gated.head ?? (await emptyTreeOf({ bin, cwd: root, env }).catch(() => null)) : null;
  if (gated?.tree && !base) return null;
  const staged = await list(gated?.tree ? [base as string, gated.tree] : ['--cached']);
  if (!staged) return null;
  const files = new Map(staged.map((f) => [f.path, f]));
  if (allTracked) {
    const edits = await list([]);
    if (!edits) return null;
    for (const f of edits) files.set(f.path, f);
  }
  return [...files.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** A blob's text (`:./path` staged, `HEAD:./path`, `<sha>:./path`), or null when git has none. */
async function blob(bin: string, root: string, env: Env, spec: string) {
  const r = await gitRead(bin, ['cat-file', 'blob', spec], root, env);
  return r.code === 0 ? normalizeText(r.stdout) : null;
}

/**
 * Several blobs in one `git cat-file --batch` (a git start costs 100-200 ms on Windows): spec → text, or null for one
 * git does not have. Read as bytes, since the batch gives each size in bytes. Null when git fails.
 */
function blobs(bin: string, root: string, env: Env, specs: string[]): Map<string, string | null> | null {
  const out = new Map();
  const list = specs.filter((s) => !/[\r\n]/.test(s));
  if (!list.length) return out;
  const r = spawnSync(bin, [...GIT_GUARD, 'cat-file', '--batch'], { cwd: root, env, input: list.map((s) => `${s}\n`).join(''), shell: false, windowsHide: true, timeout: READ_TIMEOUT_MS, maxBuffer: 512 * 1024 * 1024 });
  if (r.error || r.status !== 0 || !Buffer.isBuffer(r.stdout)) return null;
  const buf = r.stdout;
  let at = 0;
  for (const spec of list) {
    const nl = buf.indexOf(0x0a, at);
    if (nl < 0) break;
    const m = /^[0-9a-f]{40,64} (\w+) (\d+)$/.exec(buf.toString('utf8', at, nl));
    at = nl + 1;
    if (!m) {
      out.set(spec, null); // "<spec> missing"
      continue;
    }
    const size = Number(m[2]);
    out.set(spec, m[1] === 'blob' ? normalizeText(buf.toString('utf8', at, at + size)) : null);
    at += size + 1;
  }
  return out;
}

function readText(file: string) {
  try {
    return normalizeText(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The constants a source text defines, read as lint-drift reads src/: name → [{ file, line, value }] (null: no number). */
function textConstants(text: unknown, file: string) {
  const out = new Map<string, Array<{ file: string; line: number; value: number | null }>>();
  commentsBlanked(String(text ?? ''), { hash: /\.(?:gd|py)$/i.test(file) }).split(/\r?\n/).forEach((l, i) => {
    for (const d of definitionsIn(l)) {
      if (!out.has(d.name)) out.set(d.name, []);
      out.get(d.name)!.push({ file, line: i + 1, value: d.value });
    }
  });
  return out;
}

const NUMBER_TOKEN_RE = /[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|[+-]?\.\d+/g;
/** Every number a cell holds ("400 then 250" → [400, 250]). */
const numbersIn = (s: unknown) => [...String(s ?? '').replace(/−/g, '-').matchAll(NUMBER_TOKEN_RE)].map((m) => Number(m[0].replace(/,/g, ''))).filter(Number.isFinite);

/** A wiki page from its text, shaped as loadBundle gives it. */
function pageFrom(rel: string, text: unknown) {
  const t = normalizeText(text);
  const { data, body, error } = parseFrontmatter(t);
  return { path: rel, data, body, error, bodyLine: t.slice(0, t.length - body.length).split('\n').length, text: t };
}

/**
 * The text a wiki file will have in the commit: `(projectRelPath, workingText) → text`, or null when the commit will not
 * hold it (untracked). Staged-only, an edited page that is not staged keeps its staged text; with allTracked the working
 * text goes in. When git cannot say, the working text.
 */
async function committedWiki({ bin, root, env, wikiRel, allTracked, staged = null }: { bin: string; root: string; env: Env; wikiRel: string; allTracked: boolean; staged?: StagedTree | null }) {
  // a staged-snapshot commit holds exactly its tree's pages
  if (staged?.tree) return async (rel: string) => blob(bin, root, env, stagedSpec(staged, rel));
  const names = async (args: string[]) => {
    const r = await gitRead(bin, args, root, env);
    return r.code === 0 ? new Set(r.stdout.split('\0').filter(Boolean)) : null;
  };
  const tracked = await names(['ls-files', '-z', '--', wikiRel]);
  const edited = allTracked ? new Set() : await names(['diff', '--name-only', '-z', '--no-color', '--no-renames', '--relative', '--', wikiRel]);
  return async (rel: string, working: string) => {
    if (!tracked || !edited) return working;
    if (!tracked.has(rel)) return null;
    return edited.has(rel) ? blob(bin, root, env, `:./${rel}`) : working;
  };
}

type DriftFinding = { name: string, page: string, line: number, wiki: string, code: number | null, file: string, codeLine: number, level: 'note' | 'warn', unstagedFix: boolean };

/**
 * The constants a staged code file under src/ defines with a new or changed number, against the feel rows of the
 * wiki as the commit will hold it. A row whose value differs from every definition of its constant (src/'s, the staged
 * files read as staged) is a finding: `warn`, or `note` when the row's cell names the new number too ("400 then
 * 250": a sequence, not a value).
 */
async function constantDrift({ bin, root, env, files, allTracked, wikiRoot, wikiRel, staged: gated = null }: { bin: string; root: string; env: Env; files: Array<{ path: string; status: string }>; allTracked: boolean; wikiRoot: string; wikiRel: string; staged?: StagedTree | null }) {
  const code = files.filter((f) => f.status !== 'D' && f.path.startsWith('src/') && (CODE_FILE_RE.test(f.path) || /\.json$/i.test(f.path)));
  if (!code.length) return { findings: [], notes: [] };
  if (code.length > MAX_DRIFT_FILES) return { findings: [], notes: [`${code.length} code files are staged: the constant check skipped them (pixelriver wiki lint lists tuning-drift)`] };
  const changed = new Map();
  const staged = new Map();
  const texts = blobs(bin, root, env, code.flatMap((f) => [...(allTracked ? [] : [stagedSpec(gated, f.path)]), ...(f.status === 'A' ? [] : [`HEAD:./${f.path}`])]));
  if (!texts) return { findings: [], notes: ['git could not read the staged code files, so the constant check did not run (pixelriver wiki lint lists tuning-drift)'] };
  for (const f of code) {
    const text = allTracked ? readText(path.join(root, f.path)) : texts.get(stagedSpec(gated, f.path)) ?? null;
    if (text === null) continue;
    const consts = textConstants(text, f.path);
    staged.set(f.path, consts);
    const head = textConstants(texts.get(`HEAD:./${f.path}`) ?? '', f.path);
    for (const [name, defs] of consts) {
      const nums = defs.filter((d): d is typeof d & { value: number } => d.value !== null);
      const before = (head.get(name) ?? []).filter((d): d is typeof d & { value: number } => d.value !== null);
      if (!nums.length || (before.length && nums.every((d) => before.some((b) => sameNumber(b.value, d.value))))) continue;
      changed.set(name, [...(changed.get(name) ?? []), ...nums]);
    }
  }
  if (!changed.size) return { findings: [], notes: [] };
  const all = codeConstants(root);
  for (const [name, defs] of all) {
    const keep = defs.filter((d) => !staged.has(d.file));
    if (keep.length) all.set(name, keep);
    else all.delete(name);
  }
  for (const consts of staged.values()) for (const [name, defs] of consts) all.set(name, [...(all.get(name) ?? []), ...defs]);
  const defined = { has: (n: string) => all.has(n) };
  const touching = (rows: ReturnType<typeof feelRows>) => rows.filter((r) => r.names.some((n) => changed.has(n)));
  let pages: BundlePage[] = [];
  try {
    pages = loadBundle(wikiRoot).filter((p) => !p.error && p.data?.status !== 'deprecated');
  } catch {
    pages = [];
  }
  const candidates = pages.map((page) => ({ page, rows: touching(feelRows(page, defined)) })).filter((x) => x.rows.length);
  if (!candidates.length) return { findings: [], notes: [] };
  const view = await committedWiki({ bin, root, env, wikiRel, allTracked, staged: gated });
  const findings: DriftFinding[] = [];
  for (const { page, rows: workRows } of candidates) {
    const rel = wikiRel === '.' ? page.path : `${wikiRel}/${page.path}`;
    const text = await view(rel, page.text);
    if (text === null) continue;
    const same = text === page.text;
    const rows = same ? workRows : touching(feelRows(pageFrom(page.path, text), defined));
    for (const row of rows) {
      const values = rowValues(row);
      row.names.forEach((name, k) => {
        const mine = changed.get(name);
        const w = values[k];
        if (!mine || w === null) return;
        const unit = `${row.unit} ${row.value} ${name}`;
        if ((all.get(name) ?? []).some((d) => d.value !== null && sameNumber(w, d.value, unit))) return;
        const c = mine[0];
        const cell = row.names.length > 1 ? (row.value.split(/\s*\/\s*/)[k] ?? row.value) : row.value;
        const work = same ? null : workRows.find((r) => r.names.includes(name));
        const workSays = work ? rowValues(work)[work.names.indexOf(name)] : null;
        findings.push({
          name, page: rel, line: row.line, wiki: clip(cell, 40), code: c.value, file: c.file, codeLine: c.line,
          level: numbersIn(cell).some((n) => sameNumber(n, c.value, unit)) ? 'note' : 'warn',
          unstagedFix: workSays !== null && workSays !== undefined && sameNumber(workSays, c.value, unit),
        });
      });
    }
  }
  return { findings, notes: [] };
}

type GateBase = { sha: string; at: number; subject: string; kind: 'milestone' | 'first-code' };

/**
 * Where "unchanged since" counts from: the last commit whose subject starts with M<n> (in the project), else the first
 * commit of src/, else null (no code committed yet).
 */
async function gateBase(bin: string, root: string, env: Env): Promise<GateBase | null> {
  const parse = (line: string) => {
    const [sha = '', ct = '', ...rest] = line.split('\t');
    return /^[0-9a-f]{7,64}$/.test(sha) ? { sha, at: Number(ct) * 1000, subject: rest.join('\t') } : null;
  };
  const m = await gitRead(bin, ['log', '--no-color', '-E', '--grep=^M[0-9]+', '--format=%H%x09%ct%x09%s', '-n', '50', '--', '.'], root, env);
  if (m.code === 0) {
    for (const line of m.stdout.split(/\r?\n/)) {
      const c = parse(line);
      if (c && messageMilestones(c.subject).length) return { ...c, kind: 'milestone' };
    }
  }
  const s = await gitRead(bin, ['log', '--no-color', '--reverse', '--format=%H%x09%ct%x09%s', '--', 'src'], root, env);
  const first = s.code === 0 ? parse(s.stdout.split(/\r?\n/).find(Boolean) ?? '') : null;
  return first ? { ...first, kind: 'first-code' } : null;
}

const baseText = (b: { kind: string; sha: string; subject: string }) => (b.kind === 'milestone' ? `the last M commit ${short(b.sha)} ("${clip(b.subject, 50)}")` : `the first commit of src/ (${short(b.sha)})`);

/** How far back the gate reads the commits since its base for the reasons they carry. */
const TRAILER_COMMITS = 500;

/**
 * The reasons the gate recorded in the base commit and the project's commits after it: `Wiki-unchanged:` and
 * `No-learnings:` lines (withTrailers writes them), newest first. Empty when git cannot list them.
 */
async function reasonsSince(bin: string, root: string, env: Env, base: { sha: string }): Promise<Array<{ sha: string; key: 'Wiki-unchanged' | 'No-learnings'; value: string }>> {
  // HEAD --not <base>^@: the base and its descendants (a root commit's ^@ is nothing: all of HEAD)
  const r = await gitRead(bin, ['log', '--no-color', '--format=%x1e%H%x1f%B', '-n', String(TRAILER_COMMITS), 'HEAD', '--not', `${base.sha}^@`, '--', '.'], root, env);
  if (r.code !== 0) return [];
  const out = [];
  for (const rec of r.stdout.split('\x1e')) {
    const [sha = '', body = ''] = rec.split('\x1f');
    for (const m of body.matchAll(/^(Wiki-unchanged|No-learnings):[ \t]*(\S.*?)\s*$/gm)) out.push({ sha: sha.trim(), key: m[1] as 'Wiki-unchanged' | 'No-learnings', value: m[2] });
  }
  return out;
}

/** Does this owner count as the page that owns a code file (not a record, index, asset or decision page, nor the architecture map's own row)? */
const countsAsOwner = (o: ReturnType<typeof wikiOwners>[number]['owners'][number]) =>
  !RECORD_PAGES.has(o.page) && !/(?:^|\/)index\.md$/.test(o.page) && !/^(?:assets|decisions)\//.test(o.page) && !(o.rank === RANK.map && o.section !== null);

/**
 * The wiki pages owning the commit's files under src/, public/ and index.html (each file's best owner,
 * `pixelriver wiki owners`) that the commit leaves as they were at the base (`baseOf()`, asked only when some file has an owner).
 * @returns null when it cannot be told
 */
async function unchangedOwners({ bin, root, env, files, allTracked, wikiRel, baseOf, staged = null }: { bin: string; root: string; env: Env; files: Array<{ path: string; status: string }>; allTracked: boolean; wikiRel: string; baseOf: () => Promise<GateBase | null | undefined>; staged?: StagedTree | null }): Promise<Array<{ page: string; files: string[] }> | null> {
  const watched = files.filter((f) => f.status !== 'D' && WATCHED.some((w) => f.path === w || f.path.startsWith(`${w}/`)));
  if (!watched.length) return null;
  let owned;
  try {
    owned = wikiOwners(root, watched.map((f) => f.path));
  } catch {
    return null;
  }
  const byPage = new Map<string, string[]>();
  for (const o of owned) {
    const top = o.owners.find(countsAsOwner);
    if (top) byPage.set(top.page, [...(byPage.get(top.page) ?? []), o.file]);
  }
  const base = byPage.size ? await baseOf() : null;
  if (!base) return null;
  // the wiki as the commit will hold it against the base: the gated tree's (staged), the index's, or the working tree's
  const sides = staged?.tree ? [base.sha, staged.tree] : [...(allTracked ? [] : ['--cached']), base.sha];
  const r = await gitRead(bin, ['diff', '--name-only', '-z', '--no-color', '--no-renames', '--relative', ...sides, '--', wikiRel], root, env);
  if (r.code !== 0) return null;
  const prefix = wikiRel === '.' ? '' : `${wikiRel}/`;
  const changed = new Set(r.stdout.split('\0').filter(Boolean).map((p) => (p.startsWith(prefix) ? p.slice(prefix.length) : p)));
  return [...byPage].filter(([page]) => !changed.has(page)).map(([page, list]) => ({ page, files: list }));
}

/** Scenario runs with a failure (not one in which scenarios only ran out of time) since `since` (ms): .pixelriver/scenarios/<run>/report.json. */
function redRunsSince(root: string, since: number) {
  const dir = path.join(root, '.pixelriver', 'scenarios');
  let names = [];
  try {
    names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'latest').map((e) => e.name);
  } catch {
    return 0;
  }
  let n = 0;
  for (const name of names) {
    const file = path.join(dir, name, 'report.json');
    try {
      if (statSync(file).mtimeMs < since) continue;
      const r = JSON.parse(readFileSync(file, 'utf8'));
      if (Number(r?.failed) > 0 && !r.unproven) n += 1;
    } catch {
      // no report in that folder
    }
  }
  return n;
}

/** Signals recorded since `since` (ms), by kind. */
function signalsSince(root: string, since: number) {
  const out: Record<string, number> = {};
  let text = '';
  try {
    text = readFileSync(path.join(root, SIGNALS_LOG), 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const s = JSON.parse(line);
      const at = Date.parse(s?.at);
      if (typeof s?.kind === 'string' && Number.isFinite(at) && at >= since) out[s.kind] = (out[s.kind] ?? 0) + 1;
    } catch {
      // a torn line
    }
  }
  return out;
}

/**
 * Record a signal for the M gate's summary: `tick-refused` from a refused `pixelriver wiki tick`, `force` from an
 * `pixelriver project set --force` that was refused (--force alone overrides nothing: only the user's words do). Usage
 * errors are no signal. Best effort; never throws.
 * @param root project root
 */
export function recordGateSignal(root: string, kind: string, detail: Record<string, unknown> = {}, now: Date = new Date()) {
  try {
    const file = path.join(root, SIGNALS_LOG);
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify({ ...detail, kind, at: now.toISOString() })}\n`);
  } catch {
    // a read-only folder: the signal is lost, the command is not
  }
}

/**
 * The wiki check of a gate commit, before the gate runs (see the head of this file). `applies` is false outside an
 * PixelRiver project. Severity: the record checks are warnings (on an ordinary commit while building, the pages left as
 * they were are a note); only an M2+ commit with an asset pipeline not started is refused.
 */
export async function wikiPrecheck({ bin, root, env = process.env, files, message, allTracked = false, wikiUnchanged = null, noLearnings = null, staged = null }: {
    bin: string; root: string; env?: Record<string, string | undefined>; files: Array<{ path: string; status: string }>;
    message: string; allTracked?: boolean; wikiUnchanged?: string | null; noLearnings?: string | null; staged?: StagedTree | null;
  }): Promise<WikiCheck> {
  const out: WikiCheck = { applies: false, stage: 'building', milestones: messageMilestones(message), recordsOnly: false, wikiRel: null, refusals: [], warnings: [], notes: [], checks: [], drift: [], unchanged: [], trailers: [], logLines: [], base: null, signals: null, health: null };
  let project;
  try {
    project = readProject(root);
  } catch {
    return out;
  }
  const wikiRoot = wikiRootFor(root, project);
  const wikiRel = toPosix(path.relative(root, wikiRoot)) || '.';
  const prefix = wikiRel === '.' ? '' : `${wikiRel}/`;
  Object.assign(out, { applies: true, wikiRel, recordsOnly: files.length > 0 && files.every((f) => (prefix ? f.path.startsWith(prefix) : /\.md$/i.test(f.path))) });
  const pages = ['game.md', 'plan.md'].map((rel) => readWikiPage(wikiRoot, rel)).filter(Boolean) as BundlePage[];
  const finishing = projectStage(project, pages).stage === 'finishing';
  out.stage = finishing ? 'finishing' : 'building';
  const isM = out.milestones.length > 0;
  /** A warning on an M commit and at Finishing or done; a note on an ordinary commit while building. */
  const levelFor = (mCommit: boolean) => (finishing || mCommit ? 'warn' : 'note');
  const say = (rule: string, level: 'refuse' | 'warn' | 'note', text: string, extra: Record<string, unknown> = {}) => {
    out.checks.push({ rule, level, ...extra });
    (level === 'refuse' ? out.refusals : level === 'warn' ? out.warnings : out.notes).push(text);
  };
  const waiver = parseWikiUnchanged(wikiUnchanged, wikiRel);

  // 1. a staged constant against its feel row: a warning at every stage, with the one line that puts the two in step
  const drift = await constantDrift({ bin, root, env, files, allTracked, wikiRoot, wikiRel, staged });
  out.notes.push(...drift.notes);
  for (const d of drift.findings) {
    out.drift.push(d);
    const where = `${d.file}:${d.codeLine} sets ${d.name} = ${d.code}, but ${d.page}:${d.line} says ${d.wiki}`;
    if (d.level === 'note') say('constant-drift', 'note', `${where} (the row names ${d.code} too): check the row says what the game does`, { name: d.name });
    else {
      const fix = d.unstagedFix ? `git add ${d.page} (its row already says ${d.code} in the working tree)` : `${d.page}:${d.line}: ${d.wiki} -> ${d.code} (or set ${d.file}:${d.codeLine} back to ${d.wiki} if the feel was not meant to change)`;
      say('constant-drift', 'warn', `${where}. Fix: ${fix}`, { name: d.name });
    }
  }

  // 2. the pages owning the commit's files, unchanged since the last M commit
  let base: GateBase | null | undefined;
  const baseOf = async () => {
    if (base === undefined) {
      base = await gateBase(bin, root, env);
      if (base) out.base = { sha: base.sha, subject: base.subject, kind: base.kind };
    }
    return base;
  };
  /** The reasons recorded since the base (reasonsSince), read once when a check needs them. */
  let reasons: Awaited<ReturnType<typeof reasonsSince>> | undefined;
  const reasonsOf = async () => {
    const b = await baseOf();
    if (reasons === undefined) reasons = b ? await reasonsSince(bin, root, env, b) : [];
    return reasons;
  };
  let stale = await unchangedOwners({ bin, root, env, files, allTracked, wikiRel, baseOf, staged });
  let waiverSaid = false;
  if (stale?.length) {
    // stale holds pages only when unchangedOwners had a base from baseOf(), so base is set from here on
    const level = levelFor(isM);
    // a page a commit since the base cleared with a Wiki-unchanged reason counts as kept, as an edit to it would
    const earlier = (await reasonsOf()).filter((x) => x.key === 'Wiki-unchanged' && x.sha !== base!.sha).map((x) => readWaiver(x.value, wikiRel)).filter(Boolean) as Array<NonNullable<ReturnType<typeof readWaiver>>>;
    const kept = stale.filter((s) => earlier.some((w) => w.all || w.pages.includes(s.page)));
    if (kept.length) out.checks.push({ rule: 'wiki-unchanged', level, cleared: 'trailer', pages: kept.length });
    stale = stale.filter((s) => !kept.includes(s));
    const cleared = stale.filter((s) => waiver && (waiver.all || waiver.pages.includes(s.page)));
    const left = stale.filter((s) => !cleared.includes(s));
    out.unchanged = left.map((s) => ({ page: `${prefix}${s.page}`, files: s.files }));
    if (cleared.length && level !== 'note') {
      // the pages it cleared, by name (an "all" names them too), so a later commit reads exactly which pages were kept
      // cleared is empty without a waiver
      const named = `${cleared.map((s) => s.page).join(', ')}: ${waiver!.why}`;
      waiverSaid = true;
      out.trailers.push(`Wiki-unchanged: ${named}`);
      out.logLines.push(`left wiki pages unchanged: ${named}`);
      out.checks.push({ rule: 'wiki-unchanged', level, cleared: 'flag', pages: cleared.length });
      const extra = waiver!.pages.filter((p) => !cleared.some((s) => s.page === p));
      if (extra.length) out.notes.push(`--wiki-unchanged also names ${extra.join(', ')}, which ${extra.length === 1 ? 'needs' : 'need'} no reason in this commit, so only ${cleared.map((s) => s.page).join(', ')} went into the trailer`);
    }
    if (left.length) {
      const list = left.slice(0, 5).map((s) => `${prefix}${s.page} (${s.files[0]}${s.files.length > 1 ? ` +${s.files.length - 1}` : ''})`).join(', ') + (left.length > 5 ? `, +${left.length - 5} more` : '');
      const head = `${plural(left.length, 'wiki page')} owning this commit's files ${left.length === 1 ? 'is' : 'are'} unchanged since ${baseText(base!)}: ${list}`;
      say('wiki-unchanged', level, level === 'note'
        ? `${head}: when this change made something there untrue, update it by the M commit (pixelriver wiki owners --since ${short(base!.sha)} lists the owners)`
        : `${head}: update what the change made untrue and git add ${left.length === 1 ? 'it' : 'them'}, or pass --wiki-unchanged "<page|all>: <why>"`, { pages: left.length });
      if (waiver && !cleared.length && level !== 'note') {
        waiverSaid = true;
        out.notes.push(`--wiki-unchanged names ${waiver.pages.join(', ')}, none of the unchanged owning pages (${left.map((s) => s.page).join(', ')}), so nothing was recorded`);
      }
    }
  }
  if (waiver && !waiverSaid) {
    out.notes.push('--wiki-unchanged was not needed (no unchanged owning page to clear on an M commit or at Finishing), so nothing was recorded');
  }

  // 3. an M<n> commit while M<n> has open tasks
  const outline = planOutline(pages.find((p) => p.path === 'plan.md') ?? null);
  for (const n of out.milestones) {
    const m = outline.milestones.find((x) => x.n === n);
    if (!m) {
      out.notes.push(`${prefix}plan.md has no milestone M${n} with tasks: add it to the plan, or start the message with something other than "M${n}"`);
      continue;
    }
    const open = m.items.filter((x) => !x.closed);
    if (!open.length) continue;
    say('milestone-open', levelFor(true), `M${n} has ${plural(open.length, 'open task')}, first: "${clip(open[0].claim, 70)}" (${prefix}plan.md:${open[0].line}): tick it with its evidence (pixelriver wiki tick plan.md "<task>" --evidence <ref…>) or record it as left open (--gap "<reason>"), then pixelriver milestone close M${n} --playable "<what the player can do now>"`, { milestone: n });
  }
  // 3b. an M<n> commit while an earlier milestone has not one task ticked: built out of plan order (such as all of
  //     M3's sections on code stand-ins while M2's art trial and character bake-off have not started)
  const first = Math.min(...out.milestones);
  const skipped = Number.isFinite(first) ? outline.milestones.filter((m) => !m.finishing && m.n < first && m.items.length && !m.items.some((x) => x.closed)) : [];
  if (skipped.length) {
    const m = skipped[0];
    say('milestone-order', 'warn', `M${first} work while ${skipped.map((x) => `M${x.n}`).join(', ')} has not one task done (first: "${clip(m.items[0].claim, 70)}", ${prefix}plan.md:${m.items[0].line}): the plan's order holds (the art trial comes before bulk content, and generated models, rigs and music take the longest: start them in the background now); if the order changed on purpose, move the tasks in plan.md and log why`, { milestone: first, skipped: skipped.map((x) => x.n) });
  }

  // 3c. the asset pipeline (asset-pipeline.mts): an M2+ commit is refused while an aspect that needs generated or
  //     bake-off assets shows no start; "Asset pipeline later: <reason>" on art/direction.md turns it into a note
  if (Math.max(0, ...out.milestones) >= 2) {
    const p = assetPipeline(root, project, { wikiRoot });
    if (p.missing.length) {
      if (p.later) say('asset-pipeline', 'note', `asset pipeline not started for ${p.missing.map((m) => m.aspect).join(', ')}: later on purpose ("${p.later}")`);
      else say('asset-pipeline', 'refuse', pipelineText(p, `M${Math.max(...out.milestones)} not committed`), { aspects: p.missing.map((m) => m.aspect) });
    }
  }

  // 4. learnings still empty from M2 on: an M2+ commit; at Finishing, once two milestones are done, also a commit
  //    holding more than records, until a No-learnings reason is in the last M commit or a commit after it
  const doneMilestones = outline.milestones.filter((m) => m.open === 0).length;
  const mGate = Math.max(0, ...out.milestones) >= 2;
  const finishingCheck = !mGate && finishing && doneMilestones >= 2 && !out.recordsOnly;
  let usedNoLearnings = false;
  let notNeeded = finishing && doneMilestones >= 2 ? 'a commit of records only is not checked' : 'no M2+ commit';
  if (mGate || finishingCheck) {
    let count = null;
    try {
      count = ownerIndex(root).learnings.length;
    } catch {
      count = null;
    }
    notNeeded = count === null ? 'learnings.md could not be read' : 'learnings.md has entries';
    if (count === 0) {
      const level = levelFor(true);
      const given = finishingCheck ? (await reasonsOf()).find((x) => x.key === 'No-learnings') : null;
      if (given) {
        notNeeded = `commit ${short(given.sha)} gave a No-learnings reason since the last M commit`;
        out.checks.push({ rule: 'learnings-empty', level, cleared: 'trailer' });
      } else if (noLearnings) {
        usedNoLearnings = true;
        out.trailers.push(`No-learnings: ${noLearnings}`);
        out.logLines.push(`no learnings entry yet: ${noLearnings}`);
        out.checks.push({ rule: 'learnings-empty', level, cleared: 'flag' });
      } else {
        say('learnings-empty', level, `${prefix}learnings.md has no entry after ${plural(doneMilestones, 'done milestone')}: record what cost more than one attempt (a red run, a refused tick, a tool workaround with its exact command): pixelriver wiki learn "<area>: <title>" --symptom … --cause … --fix …, or pass --no-learnings "<why>"`);
      }
    }
  }
  if (noLearnings && !usedNoLearnings) out.notes.push(`--no-learnings was not needed (${notNeeded}), so nothing was recorded`);

  // 5. media this commit takes that was made again since its record: named once, by the commit that takes it (not what is
  // handed in to an open run, whose answer records it)
  const media = files.filter((f) => f.status !== 'D' && !CODE_FILE_RE.test(f.path) && !/\.(?:md|json)$/i.test(f.path)).map((f) => f.path);
  if (media.length) {
    const { staleAt, staleLines } = await import('./recipes/stale-records.mts');
    const { ASSET_DIRS, isAssetMedia, shippedMedia } = await import('./services/licenses.mts');
    const art = media.filter((f) => isAssetMedia(f, root));
    const held = (await import('./recipes/shipping.mts')).heldByRuns(root, art);
    for (const line of staleLines(staleAt(root, art.filter((f) => !held.has(f))), () => staleAt(root, shippedMedia(root, ASSET_DIRS)))) say('record-stale', 'note', line);
  }

  // 6. the M gate's summary: the milestone's signals next to the new learnings, the wiki's health, the inbox
  if (isM) {
    const b = await baseOf();
    const since = b?.kind === 'milestone' ? b.at : 0;
    const sig = signalsSince(root, since);
    let health = null;
    try {
      health = wikiHealth(root);
    } catch {
      health = null;
    }
    out.signals = {
      since: b?.kind === 'milestone' ? b.sha : null,
      red: redRunsSince(root, since),
      refusedTicks: sig['tick-refused'] ?? 0,
      force: sig.force ?? 0,
      learnings: health ? health.learnings : null,
      learningsNew: health ? health.learningsNew : null,
    };
    out.health = health ? { line: health.line, inbox: health.inbox, drift: health.drift } : null;
  }
  return out;
}

/**
 * The lines the wiki check prints after the run: its warnings and notes, then the M gate's summary.
 */
export function wikiCheckLines(w: WikiCheck | null): string[] {
  if (!w?.applies) return [];
  const lines = [...w.warnings.map((t) => `warning: ${t}`), ...w.notes.map((t) => `note: ${t}`)];
  const s = w.signals;
  if (s) {
    const found = [s.red && plural(s.red, 'red scenario run'), s.refusedTicks && plural(s.refusedTicks, 'refused tick'), s.force && plural(s.force, '--force use')].filter(Boolean);
    const learned = s.learnings === null ? '' : `; learnings: ${s.learningsNew === null ? '' : `+${s.learningsNew} new, `}${s.learnings} in all`;
    const label = w.milestones.map((n) => `M${n}`).join(', ');
    lines.push(`${label} signals since ${s.since ? short(s.since) : 'the start'}: ${found.length ? found.join(', ') : 'no red scenario runs, refused ticks or --force uses recorded'}${learned}`);
  }
  if (w.health) {
    lines.push(w.health.line);
    if (w.health.inbox) lines.push(`wiki inbox: ${plural(w.health.inbox, 'report line')} from subagents wait${w.health.inbox === 1 ? 's' : ''}: pixelriver wiki inbox`);
  }
  return lines;
}

/**
 * A commit whose run is not green only because scenarios ran out of time (scenarios.mts unprovenNames: `unproven`).
 * While building, an ordinary commit goes in as a checkpoint: a trailer and its line name what is not proven, and those
 * scenarios stay owed. A commit that closes a milestone ("M<n>: …") and any at Finishing need every scenario proven.
 * null when nothing is unproven.
 */
export function checkpointOf(unproven: readonly string[] | null | undefined, { message, stage }: { message: string; stage: 'building' | 'finishing' }): { names: string[]; trailer: string; refused: null } | { names: string[]; refused: string } | null {
  if (!unproven?.length) return null;
  const names = [...unproven];
  const shown = `${names.slice(0, 20).join(', ')}${names.length > 20 ? ` and ${names.length - 20} more` : ''}`;
  const milestones = messageMilestones(message);
  const needs = stage === 'finishing' ? 'at Finishing every scenario is proven before a commit' : milestones.length ? `a commit that closes ${milestones.map((n) => `M${n}`).join(', ')} needs every scenario proven` : null;
  if (needs) return { names, refused: `${shown} ran out of time, and ${needs}: run them again when the machine is quieter (pixelriver scenario run --changed)${stage === 'finishing' ? '' : ', or save the work now under a message that does not start with M<n>'}` };
  return { names, trailer: `Not-proven: ${shown} (ran out of time; owed to the next gate run)`, refused: null };
}

/** A plan task or a scenario's `proves` as compared: its words alone, without marks, "Asked for:" or a leading article. */
const claimWords = (s: unknown) => String(s ?? '').toLowerCase().replace(/[*_`"]/g, '').replace(/^\s*(?:asked for|plan task|task)\s*:\s*/, '').replace(/^\s*(?:a|an|the)\s+/, '').replace(/\s+/g, ' ').replace(/[\s.!;:]+$/, '').trim();

/** What a task's accept may say beside the scenarios it cites and still ask for nothing more: "accept: scenario:boss passes". */
const ACCEPT_WORDS = /\b(?:accept|the|scenarios?|pass(?:es|ed)?|is|are|green|and|in|gate)\b|[\s\p{P}]/giu;

/** An open plan task a passing scenario speaks for; `asks`: what its accept asks for that no scenario of it checked, else null. */
type SpokenFor = { line: number; claim: string; milestone: string; scenario: string; asks: string | null };

/** A line that starts a block of its own, so it never goes on with the task above it: a list item, a heading, a fence, a comment, a rule. */
const OWN_BLOCK_RE = /^(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|```|~~~|<!--|(?:[-*_]\s*){3,}$)/;
/** How far a line is indented, a tab as four. */
const indentOf = (l: string) => (/^\s*/.exec(l)?.[0] ?? '').replace(/\t/g, '    ').length;

/**
 * The lines that belong to a task (its own is 1-based `line`), as one text: the indented ones under it (a wrapped accept,
 * a nested bullet) and, as Markdown reads them, those that follow at once with no indent. A nested checkbox is a task of
 * its own: it and what is indented under it are left out, and what comes after it is read.
 */
function textUnder(lines: readonly string[], line: number): string {
  const own = indentOf(lines[line - 1] ?? '');
  const out: string[] = [];
  // the nested checkbox whose lines are passed over, by its indent
  let nested: number | null = null;
  let blank = false;
  for (const l of lines.slice(line)) {
    if (!l.trim()) {
      blank = true;
      continue;
    }
    if (/^\S/.test(l) && (blank || OWN_BLOCK_RE.test(l))) break;
    blank = false;
    if (CHECKBOX_RE.test(l)) {
      if (indentOf(l) <= own) break;
      nested = indentOf(l);
      continue;
    }
    if (nested !== null && indentOf(l) > nested) continue;
    nested = null;
    out.push(l.trim());
  }
  return out.join(' ');
}

/**
 * The open milestone tasks the passing scenarios speak for: a task whose accept cites them (`scenario:<name>`), all of
 * them passed, or whose claim is what a scenario's `proves` says, word for word. It is proven (`asks` null) when the
 * accept asks for nothing more than that they pass: the scenario checked nothing else it says, so such a task is ticked
 * by hand (what stands on the lines under the task is read with it: textUnder). A near match speaks for nothing. A scenario counts
 * when every run of it passed; Finishing's tasks are never ticked this way.
 */
export function provenTasks(plan: { text: string; error?: unknown } | null, results: ReadonlyArray<{ name: string; status: string; proves?: string }>): SpokenFor[] {
  const passed = new Map<string, string>();
  for (const x of results) if (results.every((y) => y.name !== x.name || y.status === 'pass')) passed.set(x.name, claimWords(x.proves));
  const lines = plan?.text.split('\n') ?? [];
  const open = planOutline(plan).milestones.filter((m) => !m.finishing).flatMap((m) => m.items.filter((x) => !x.closed).map((x) => ({ ...x, id: m.id, text: `${x.text} ${textUnder(lines, x.line)}` })));
  return open.flatMap((t) => {
    const refs = refsIn(t.text);
    const cited = refs.filter((r) => r.kind === 'scenario').map((r) => r.name);
    const words = claimWords(t.claim);
    // what the accept asks for besides the scenarios it cites passing
    const tail = t.text.slice(t.text.indexOf(t.claim) + t.claim.length);
    const rest = refs.filter((r) => r.kind === 'scenario').reduce((s, r) => s.replace(r.raw, ''), tail).replace(ACCEPT_WORDS, '');
    const by = cited.length ? (cited.every((n) => passed.has(n)) ? cited[0] : undefined) : [...passed].find(([, proves]) => proves !== '' && proves === words)?.[0];
    return by === undefined ? [] : [{ line: t.line, claim: t.claim, milestone: t.id, scenario: by, asks: rest === '' ? null : tail.replace(/^[\s—–-]*(?:accept\s*:)?\s*/i, '').trim() }];
  });
}

/**
 * After a gate commit: tick the open plan tasks its passing scenarios prove (provenTasks), each with `scenario:<name>` as
 * its evidence, so the plan's next task is the next work. The tick is wiki tick's own (its evidence check and stamp). One
 * whose accept asks for more stays open, and its line says for what.
 * @returns the lines to print; a task that could not be ticked is said, and never stops the commit's report
 */
export async function tickProven(root: string, results: ReadonlyArray<{ name: string; status: string; proves?: string }>): Promise<string[]> {
  const lines: string[] = [];
  let ticked = 0;
  try {
    const wikiRoot = wikiRootFor(root, readProject(root));
    const plan = readWikiPage(wikiRoot, 'plan.md');
    const tasks = provenTasks(plan, results);
    if (!plan || !tasks.length) return [];
    const { pageItems, tickItems } = await import('./wiki-records.mts');
    const items = pageItems(plan.text);
    for (const t of tasks) {
      if (t.asks !== null) {
        lines.push(`note: ${t.milestone} "${clip(t.claim, 80)}" (plan.md:${t.line}) stays open: scenario ${t.scenario} passed, but its accept asks for more than that: "${clip(t.asks, 120)}". Check it, then pixelriver wiki tick`);
        continue;
      }
      const n = items.find((it) => it.index + 1 === t.line)?.n;
      if (n === undefined) continue;
      try {
        if (tickItems(root, wikiRoot, 'plan.md', { items: [`#${n}`], evidence: [`scenario:${t.scenario}`] }).changed.length) {
          ticked += 1;
          lines.push(`ticked: ${t.milestone} "${clip(t.claim, 80)}" (plan.md:${t.line}): scenario ${t.scenario} proves it`);
        }
      } catch (err) {
        lines.push(`note: ${t.milestone} "${clip(t.claim, 80)}" was not ticked: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } catch (err) {
    lines.push(`note: the plan was not read for tasks these scenarios prove: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (ticked) lines.push('note: plan.md is changed and not staged: git add it with your next commit');
  return lines;
}

/**
 * The commit message with trailers ("Wiki-unchanged: …"): appended to a last paragraph of trailers, else as a
 * paragraph of their own.
 */
export function withTrailers(message: string, trailers: string[] = []) {
  const add = [...new Set(trailers.map((t) => String(t).replace(/\s+/g, ' ').trim()).filter(Boolean))];
  if (!add.length) return message;
  const body = String(message).replace(/\s+$/, '');
  const paras = body.split(/\n[ \t]*\n/);
  const trailing = paras.length > 1 && paras.at(-1)!.split('\n').every((l) => /^[A-Za-z][\w-]*:\s\S/.test(l));
  return `${body}${trailing ? '\n' : '\n\n'}${add.join('\n')}\n`;
}

/**
 * After a gate commit: each reason given to clear a check goes to log.md with the sha (the trailer already holds it),
 * then the `pixelriver status --line` progress line.
 */
export function afterCommit({ root, wiki, sha, message, now = new Date() }: { root: string; wiki: WikiCheck | null; sha: unknown; message: unknown; now?: Date }): { lines: string[]; logged: string[]; progress: string | null } {
  const lines = [];
  const logged = [];
  if (wiki?.applies && wiki.logLines.length) {
    try {
      const wikiRoot = wikiRootFor(root, readProject(root));
      for (const l of wiki.logLines) {
        const r = appendLog(wikiRoot, `commit ${short(sha)} ("${clip(subjectOf(message), 60)}") ${l}`, { kind: 'Update', date: now });
        logged.push(r.entry);
        lines.push(`${wiki.wikiRel}/log.md: ${r.entry}`);
      }
      lines.push(`note: ${wiki.wikiRel}/log.md is changed and not staged: git add it with your next commit (the commit's trailer already holds the reason)`);
    } catch (err) {
      // readProject, wikiRootFor and appendLog throw a CliError or a Node fs error, both Errors
      lines.push(`log.md: the reason could not be logged (${(err as Error).message}); the commit trailer holds it`);
    }
  }
  let progress = null;
  try {
    progress = computeProgress(root, { now }).line;
    lines.push(`progress: ${progress}`);
  } catch {
    progress = null;
  }
  return { lines, logged, progress };
}

/**
 * Record one gate commit attempt's wiki checks in .pixelriver/gate/checks.jsonl, and its GPU check's status (`gpu`:
 * ok, failed, not-run, off), so a milestone shows the commits made with the check off. An attempt the wiki check does
 * not apply to (outside a PixelRiver project) is recorded too, as `wikiCheck: false` with no checks, so its sha and the
 * commits it was gated apart from (`extra.combinedWith`) still reach resume. Best effort; never throws.
 */
export function recordGateChecks(root: string, { wiki, message, outcome, sha = null, ran = true, now = new Date(), gpu = null, extra = null }: { wiki: WikiCheck | null; message: string; outcome: 'refused' | 'red' | 'committed' | 'commit-failed'; sha?: string | null; ran?: boolean; now?: Date; gpu?: string | null; extra?: Record<string, unknown> | null }) {
  try {
    const file = path.join(root, CHECKS_LOG);
    mkdirSync(path.dirname(file), { recursive: true });
    // `extra`: a staged-tree gate's track, tree and the commits it was combined with (combinedWith: gated apart)
    const scope = wiki?.applies ? { stage: wiki.stage, milestones: wiki.milestones, recordsOnly: wiki.recordsOnly } : { wikiCheck: false };
    const entry = { at: now.toISOString(), subject: clip(subjectOf(message), 80), ...scope, ran, outcome, sha, ...(gpu ? { gpu } : {}), ...(extra ?? {}), checks: wiki?.applies ? wiki.checks : [] };
    appendFileSync(file, `${JSON.stringify(entry)}\n`);
  } catch {
    // measuring is best effort
  }
}
