// The correctness review: `pixelriver review packet | log | status`. Fresh read-only
// reviews of the game's own diff find bugs that critic rounds, scenarios and sweeps miss (a gamepad
// that could not buy, a per-frame HUD leak, a game-winning shortcut, a CRLF word list). It is one step: a packet (brief.md and a
// ready-to-run Workflow script), a result.json of a fixed shape, and a table on tech/verification.md that the next
// packet starts from.
import { FRESH_JUDGE } from './generation-core.mts';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime, localDate } from './dates.mts';
import { errorCode, errorMessage, isRecord } from './guards.mts';
import { evidenceIndex, kindOf, resolveRef, scenarioRuns, splitRef, unknownKinds } from './evidence.mts';
import { styled, textStyle } from './eol.mts';
import { normalizeText, parseFrontmatter } from './frontmatter.mts';
import { CliError, count as countOf, fail, usage } from './output.mts';
import { ensureLocalDir } from './build-cache.mts';
import { getVersion, linkBelowScratch, toPosix } from './paths.mts';
import { findGit, gitEnv, gitSync, repositoryFiltersOf } from './git-exec.mts';
import { findProjectRoot, PROJECT_FILE, readProject } from './project.mts';
import { capsOf } from './budget.mts';
import { grantedProject, unconfirmedConsents } from './machine-record.mts';
import { symlinkInChain } from './services/provenance.mts';
import { wikiRootFor } from './wiki.mts';
import { ownerIndex, ownersFrom } from './wiki-owners.mts';
import {
  CAPS, DEFAULT_MAX_AGENTS, NOT_NEEDED, NO_ANSWER, RECHECK_INPUT, WORKFLOW_INPUT,
  decideFinding, digestOf, orchestrationProblems, resultErrors, similarPairs, workflowScript,
} from './review-workflow.mts';

export const VERIFICATION_PAGE = 'tech/verification.md';
export const REVIEW_DIR = path.join('.pixelriver', 'review');
export const DEFAULT_MINUTES = 10;
export const MAX_PER_LENS = CAPS.maxPerLens;
export const MAX_ROUND = 99;
/** `--max-agents` bounds: 1 packet reader, 3 lenses and at least one skeptic agent per angle need 6. */
export const MIN_AGENTS = CAPS.minAgents;
export const MAX_AGENTS = CAPS.maxAgents;
/** A round's empty, valid result (the subagents and single-agent versions start from it) and the draft copied from it. */
export const RESULT_TEMPLATE = 'result-template.json';
export const RESULT_DRAFT = 'result-draft.json';
/** Row statuses that close a finding without a regression scenario: a fix no scenario step can drive, a disproved finding. */
export const UNSCRIPTABLE = 'fixed (unscriptable)';
export const NOT_A_DEFECT = 'not a defect';
const CLOSED_STATUSES = Object.freeze(['fixed', UNSCRIPTABLE, NOT_A_DEFECT]);
const SECTION_RE = /^correctness review\s+(\d+)\s*$/i;
const REVIEWED_RE = /^\s*(?:[-*+]\s+)?Reviewed:\s*`?([0-9a-f]{7,40})\.\.([0-9a-f]{7,40})`?/i;
const NOT_COVERED_RE = /^\s*(?:[-*+]\s+)?Not covered: the "([^"]+)" lens gave no answer/i;
const RAN_AS_RE = /^\s*(?:[-*+]\s+)?Ran as: (workflow|subagents|single)(?: agent)?, (\d+) agents?(?: \(fallback: (.*)\))?\.?\s*$/i;
/** Text data files (the CRLF check, and left out of the finders' diff when large). */
const DATA_RE = /\.(?:txt|csv|tsv|json|xml|ya?ml|ini|cfg)$/i;
/** A data file with at least this many changed lines is read by a summary, not in the finders' diff (a word list). */
export const BULK_LINES = 400;
const CODE_RE = /\.(?:[cm]?[jt]sx?|vue|svelte|html?|css|glsl|wgsl)$/i;
const LICENCE_RE = /(?:^|\/)(?:licen[cs]es?|third[-_]?party[-_]?notices?)\/|(?:^|\/)(?:licen[cs]e|copying|notice|unlicense|third[-_]?party[-_]?notices?)(?:[._-][^/]*)?$|[._-]licen[cs]e(?:[._-][^/]*)?$/i;
const MINIFIED_RE = /\.min\.(?:js|css)$/i;

/**
 * Why a changed file stays out of the finders' diff, or null: a licence text, a minified vendor file, or a large text
 * data file (a 70,000-line word list can make up most of a first review's diff, so the code is cut off).
 */
export function leftOutKind(f: { file: string; added: number; removed: number }): 'licence' | 'minified' | 'data' | null {
  if (LICENCE_RE.test(f.file) && !CODE_RE.test(f.file)) return 'licence';
  if (MINIFIED_RE.test(f.file)) return 'minified';
  if (DATA_RE.test(f.file) && f.added + f.removed >= BULK_LINES) return 'data';
  return null;
}

/** A pathspec or path as one POSIX shell word (what the agents' Bash tool runs). */
const shellWord = (s: string) => (/^[\w./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
const SHA_RE = /^[0-9a-f]{7,40}$/i;

/**
 * A folder path as one word of a command line an agent may run in bash, PowerShell or cmd: bare when it holds only
 * word characters, dots, slashes, colons and dashes; in double quotes when it holds none of $ ` " \ (all three shells
 * read that the same way); else the POSIX single-quoted word.
 */
export const shellPath = (s: string) => (/^[\w./:-]+$/.test(s) ? s : /[$`"\\]/.test(s) ? shellWord(s) : `"${s}"`);

/** The ids of git's empty tree (SHA-1 and SHA-256 repositories): a review of the whole history starts there. */
const EMPTY_TREES = ['4b825dc642cb6eb9a060e54bf8d69288fbee4904', '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321'];
/** `ref` (7+ characters) names git's empty tree, which is not a commit: git log and git show fail on it. */
const isEmptyTree = (ref: unknown) => {
  const s = String(ref ?? '').toLowerCase();
  return s.length >= 7 && EMPTY_TREES.some((t) => t.startsWith(s));
};
/** What a range is called: a commit range, or (from the empty tree) a range that starts before the first commit. */
const rangeNoun = (from: unknown) => (isEmptyTree(from) ? "range (its start is git's empty tree, before the first commit, not a commit)" : 'commit range');

/** The three finder lenses: each reads the whole diff and owns part of the focus checklist. */
export const LENSES = Object.freeze([
  Object.freeze({ id: 'rules', title: 'Rules and progression' }),
  Object.freeze({ id: 'input', title: 'Input, UI and devices' }),
  Object.freeze({ id: 'robustness', title: 'Robustness, performance and data' }),
]);

/** What the reviewers look for, by lens: the classes of bug that get past critics, scenarios and sweeps. */
export const FOCUS_CHECKLIST = Object.freeze([
  { lens: 'rules', text: 'Win and lose conditions and shortcuts: every way to reach a win, a game over or an ending; a condition that wins without the real goal (any book banked instead of the Codex), or a loss that can never happen.' },
  { lens: 'rules', text: 'Phase and stage changes and resets: what each transition sets, clears and keeps (timers, spawners, flags, held input, tweens); a transition that fires twice or never.' },
  { lens: 'rules', text: 'Counters and scores: one increment per event (no double counts on restart or re-entry), caps, best scores, a currency that goes negative.' },
  { lens: 'rules', text: 'Restart and second-run state: everything a new run must reset after a win, a loss, Quit to title and Restart; a second run that inherits the first run\'s state.' },
  { lens: 'rules', text: 'Anything the brief, `## Asked for` or the scope promises that the code does not do.' },
  { lens: 'input', text: 'Input paths per device: for a web game check keyboard, mouse, touch (with the compatibility click a tap fires after touchend) and gamepad, whatever the controls page lists: every game action reachable on every device the game runs on (a gamepad button table that misses an action). A controls page that marks a device n/a or leaves it empty while the game runs on it is a finding too.' },
  { lens: 'input', text: 'design/controls.md against the code: the devices its description and Input map name, every show or hide claim (touch controls that "hide on a key press" while the code switches only on pointerup), and the input API it names (a "Phaser gamepad plugin" where the code reads navigator.getGamepads). Each claim the code does not keep is a finding (the file: design/controls.md, or the code that breaks it).' },
  { lens: 'input', text: 'End cards and input grace: a held or mashed key that skips a game-over, victory or day-end card unread (no input grace, or the matching key-up clicks a focused button); one input doing two things.' },
  { lens: 'input', text: 'Pause/resume and tab blur: the game, timers, audio and held input after pause, resume, blur and focus; a game that runs on behind a menu or never comes back.' },
  { lens: 'robustness', text: 'Save and settings persistence: what is saved, when and under which key; loading old, missing or corrupt data; settings that do not survive a reload.' },
  { lens: 'robustness', text: 'Audio error and resume paths: an AudioContext made before the first gesture, a failed decode or a rejected play() promise that throws, music that does not come back after pause or blur.' },
  { lens: 'robustness', text: 'Data files and line endings: text data split on "\\n" only (a Windows clone checks text files out CRLF, so every entry ends in \\r), missing files, case-sensitive paths.' },
  { lens: 'robustness', text: 'Per-frame allocation and leaks: objects, listeners, DOM nodes, tweens or timers made per frame or per round and never freed (a HUD redraw that leaks took a run from 60 to 12 fps).' },
].map(Object.freeze<{ lens: string; text: string }, string>));

/** The wiki sections every reviewer gets as context (missing or unfilled ones are said so); a null heading is the page's frontmatter description. */
export const CONTEXT_SECTIONS: readonly (readonly [string, string | null])[] = Object.freeze([
  ['design/core-loop.md', 'Win and lose'],
  ['design/core-loop.md', 'Session loop'],
  ['design/controls.md', null], // the page's description: the devices it promises
  ['design/controls.md', 'Input map'],
  ['design/progression.md', 'Content list'],
  ['design/progression.md', 'Economy and upgrades'],
  ['ui/flow.md', 'Transitions'],
  ['design/scope.md', 'Asked for'],
  ['design/scope.md', 'Signature hook'],
]);
/** Wiki notes that cite the changed files: at most this many learnings and decisions in the brief. */
const MAX_WIKI_NOTES = 15;

const SEVERITY_TEXT = 'major: a crash, a softlock, an unwinnable or trivially winnable game, lost progress, a device that cannot play; medium: wrong behaviour a normal player meets (a wrong count or score, a skipped card, an input that does nothing on one device, a leak that slows a run); minor: a rare edge case';
const NOT_FINDINGS = 'Not findings: style, naming, refactors, missing tests, "could be cleaner", or a "might" with no path that triggers it.';
const READ_ONLY = 'READ-ONLY: never edit, create, move or delete a file (your own notes file is the one exception), never build, install, run a dev server or commit, and run only git commands that change nothing (diff, show, log, grep, blame); reading files is fine.';

// ------------------------------------------------------------------------------------------------- git

/** The reduced environment the review's git runs in (git-exec.mts gitEnv: no keys, no pager or prompt, no optional lock). */
export { gitEnv };

/**
 * Read-only git in the project (git-exec.mts: git found on PATH outside the project and its work trees, shell: false,
 * a reduced environment, no fsmonitor, textconv or external diff command, the repository's own content filters
 * switched off, a timeout). `required`: a missing git or repository, or filters that cannot be listed or switched
 * off, is a clear error; otherwise null.
 */
function gitIn(root: string, opts?: { env?: Record<string, string | undefined>; required?: true }): Git;
function gitIn(root: string, opts: { env?: Record<string, string | undefined>; required: boolean }): Git | null;
function gitIn(root: string, { env = process.env, required = true } = {}) {
  const exe = findGit(root, env);
  if (!exe) return required ? fail('pixelriver review needs git: none was found on PATH (outside the project)', 1) : null;
  let filters: string[] = [];
  const run = (args: string[], timeout = 20_000, input: string | undefined = undefined) => {
    const r = gitSync(exe, root, args, { env, timeout, maxBuffer: 64 * 1024 * 1024, filters, input });
    return { ok: !r.error && r.status === 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error ?? null };
  };
  const inside = run(['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    if (!required) return null;
    // git's own "not a git repository" answer is that; anything else (dubious ownership, a timeout, a git that cannot
    // start) is said as git or the spawn said it
    const said = inside.stderr.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
    if (inside.ok || /not a git repository/i.test(said)) return fail(`pixelriver review needs the game's git history: ${root} is not in a git repository`, 1);
    const why = inside.error ? `${errorCode(inside.error) ?? ''} ${inside.error.message ?? ''}`.trim() : said || 'no output';
    return fail(`pixelriver review needs the game's git history: git rev-parse failed in ${root}: ${why}`, 1);
  }
  // the repository's own content filters (a clean command git would run on a changed file it compares) are switched off
  const listed = repositoryFiltersOf(root, exe, env);
  if (listed === null) {
    return required ? fail(`pixelriver review: git could not list the content filters of the repository in ${root} (git config --get-regexp filter), or one has a name that cannot be switched off, so its diff is not read`, 1) : null;
  }
  filters = listed;
  const sha = (ref: unknown) => {
    if (typeof ref !== 'string' || !ref || ref.startsWith('-')) return null;
    const r = run(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return r.ok ? r.stdout.trim() || null : null;
  };
  const head = sha('HEAD');
  if (!head) return required ? fail('pixelriver review needs at least one commit: commit the game first', 1) : null;
  return {
    run,
    sha,
    head,
    isAncestor: (a: string, b: string) => run(['merge-base', '--is-ancestor', a, b]).ok,
    /** The empty tree's id in this repository (SHA-1 or SHA-256): a diff from it holds every file, the root commit's too. */
    emptyTree: () => {
      const r = run(['hash-object', '-t', 'tree', '--stdin'], 20_000, '');
      const id = r.stdout.trim();
      if (!r.ok || !/^[0-9a-f]{40,64}$/.test(id)) fail(`git hash-object -t tree failed: ${r.stderr.split(/\r?\n/)[0] || 'no output'}`, 1);
      return id;
    },
  };
}

/** The read-only git of a project, as gitIn makes it. */
type Git = {
  run: (args: string[], timeout?: number, input?: string) => { ok: boolean; stdout: string; stderr: string; error: Error | null };
  sha: (ref: unknown) => string | null;
  head: string;
  isAncestor: (a: string, b: string) => boolean;
  emptyTree: () => string;
};
/** A changed text file with its line counts. */
type ChangedFile = { file: string; added: number; removed: number };
/** A changed file kept out of the finders' diff, with why. */
type LeftOutFile = ChangedFile & { kind: 'licence' | 'minified' | 'data' };
/** The values every prompt and the brief are written from. */
type ReviewCtx = {
  root: string; gitC: string; brief: string; result: string; minutes: number; notesDir: string; finderMinutes: number; skepticMinutes: number; maxPerLens: number;
  from: string; to: string; why: string; leftOut: LeftOutFile[]; codeSpecText: string;
};
/** One table row of a `## Correctness review <n>` section. */
type ReviewRow = { id: string; severity: string; title: string; status: string; scenario: string | null; cells: string[] };
/** One `## Correctness review <n>` section of tech/verification.md. */
type ReviewSection = {
  round: number; line: number; from: string | null; to: string | null; notCovered: string[];
  orchestration: { mode: string; agents: number; fallbackReason: string | null } | null; rows: ReviewRow[];
};
/** What `reviewPacket` makes and `briefMarkdown` writes down. */
type Packet = {
  judging: typeof FRESH_JUDGE;
  round: number; at: string; root: string; outDir: string; brief: string; workflow: string; input: string; result: string; packetFile: string;
  range: { from: string; to: string }; since: { ref: string; why: string }; paths: string[]; files: ChangedFile[]; binary: number; leftOut: LeftOutFile[];
  codeSpec: string[]; added: number; removed: number; uncommitted: number; warnings: string[]; notes: string[]; minutes: number; maxAgents: number;
};
/** reviewPacket's options. */
type ReviewPacketOpts = { cwd: string; round?: number | null; since?: string | null; paths?: string[] | null; recheck?: boolean; minutes?: number; maxAgents?: number | null; owners?: typeof wikiOwnersFor; now?: Date; env?: Record<string, string | undefined> };
/** A round's packet as reviewPacket makes it without `recheck`: the brief, the round's workflow and its input, packet.json. */
export type ReviewPacket = Packet & { empty?: undefined; recheck?: undefined; nothingToRecheck?: undefined };
/** No game file changed in the range (without `recheck`): nothing was written. */
export type EmptyReviewPacket = Omit<Packet, 'brief' | 'workflow' | 'input' | 'result' | 'packetFile' | 'minutes'> & {
  empty: true; recheck?: undefined; nothingToRecheck?: undefined; brief?: undefined; workflow?: undefined; input?: undefined; result?: undefined; packetFile?: undefined; minutes?: undefined;
};
/** A recheck (`recheck`): the round's dead skeptic checks and lenses to run again (its workflow and input), or nothing to recheck. */
export type RecheckPacket = {
  judging: typeof FRESH_JUDGE;
  round: number; root: string; outDir: string; range: { from: string; to: string }; result: string; maxAgents: number; recheck: { skeptics: number; lenses: string[] }; empty?: undefined;
} & ({ nothingToRecheck: true; workflow: null; input?: undefined } | { nothingToRecheck?: undefined; workflow: string; input: string });
/** A round folder on disk. */
type DiskRound = { round: number; dir: string; packet: string | null; result: string | null };

/** The game paths a review reads: src/, index.html and public/ (the dev-only playtest kit left out), else the whole project. */
function reviewPaths(root: string, wanted: string[] | null | undefined) {
  const kit = existsSync(path.join(root, 'src', 'playtest')) ? [':(exclude)src/playtest'] : [];
  if (wanted?.length) return { paths: wanted, spec: [...wanted, ...kit] };
  const paths = ['src', 'index.html', 'public'].filter((p) => existsSync(path.join(root, p)));
  if (paths.length) return { paths, spec: [...paths, ...kit] };
  return { paths: ['.'], spec: ['.', ':(exclude)pixelriver', ':(exclude).pixelriver', ':(exclude)package-lock.json'] };
}

/** Changed text files between two commits, with line counts; binary files are counted only. Not `required`: null on a git error. */
function changedFiles(git: Git, from: string, to: string, spec: string[], opts?: { required?: true }): { files: ChangedFile[]; binary: number };
function changedFiles(git: Git, from: string, to: string, spec: string[], opts: { required: boolean }): { files: ChangedFile[]; binary: number } | null;
function changedFiles(git: Git, from: string, to: string, spec: string[], { required = true } = {}) {
  const r = git.run(['diff', '--numstat', '-z', '--no-renames', '--relative', from, to, '--', ...spec]);
  if (!r.ok && !required) return null;
  if (!r.ok) fail(`git diff ${from.slice(0, 7)}..${to.slice(0, 7)} failed: ${r.stderr.split(/\r?\n/)[0] || 'no output'}`, 1);
  const files = [];
  let binary = 0;
  for (const rec of r.stdout.split('\0')) {
    const m = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(rec);
    if (!m) continue;
    if (m[1] === '-') binary += 1;
    else files.push({ file: m[3], added: Number(m[1]), removed: Number(m[2]) });
  }
  return { files, binary };
}

/** Files in `spec` that differ from commit `since` in the working tree (committed later or not committed), plus new ones. */
function changedSinceCommit(git: Git, since: string, spec: string[]) {
  const d = git.run(['diff', '--name-only', '-z', '--relative', since, '--', ...spec]);
  const u = git.run(['ls-files', '--others', '--exclude-standard', '-z', '--', ...spec]);
  if (!d.ok) return null;
  return [...new Set([...d.stdout.split('\0'), ...(u.ok ? u.stdout.split('\0') : [])].filter(Boolean))].sort();
}

function uncommittedCount(git: Git, spec: string[]) {
  const r = git.run(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...spec]);
  return r.ok ? r.stdout.split('\0').filter((rec) => /^[ MTADRCU?!]{2} /.test(rec)).length : 0;
}

/**
 * The text files a Windows clone may check out CRLF: git's own answer per file (`git check-attr eol text`), safe only
 * with eol=lf or -text (checked out as committed). A rule for other files (`*.json text eol=lf`) does not cover them.
 */
function crlfRisk(git: Git, files: string[]) {
  const list = files.slice(0, 200);
  if (!list.length) return [];
  const r = git.run(['check-attr', '-z', 'eol', 'text', '--', ...list]);
  if (!r.ok) return list;
  const attrs = new Map();
  const parts = r.stdout.split('\0');
  for (let i = 0; i + 2 < parts.length; i += 3) attrs.set(`${parts[i]}\0${parts[i + 1]}`, parts[i + 2]);
  return list.filter((f) => attrs.get(`${f}\0eol`) !== 'lf' && attrs.get(`${f}\0text`) !== 'unset');
}

/** The finders' diff: `spec` without the changed files `leftOutKind` names (they stay in the brief's table). */
function diffScope(changed: { files: ChangedFile[]; binary: number } | null, spec: string[]) {
  const leftOut = (changed?.files ?? []).map((f) => ({ ...f, kind: leftOutKind(f) })).filter((f): f is LeftOutFile => f.kind !== null);
  return { leftOut, codeSpec: [...spec, ...leftOut.map((f) => `:(exclude,literal)${f.file}`)] };
}

// ------------------------------------------------------------------------------------------------- wiki

function projectOf(root: string) {
  try {
    return readProject(root);
  } catch {
    return null;
  }
}

/**
 * The agent cap a recorded orchestration size picks (`orchestration.size`, written with the user's consent):
 * medium keeps the default under-10 cap, large allows 20 (Claude Code's large workflowSizeGuideline, the most
 * background agents at once).
 */
export const SIZE_MAX_AGENTS = Object.freeze({ medium: DEFAULT_MAX_AGENTS, large: 20 });
/** @param project @returns */
export const sizeMaxAgents = (project: Record<string, any> | null): number | null => {
  const size = project?.orchestration?.size;
  return typeof size === 'string' && Object.hasOwn(SIZE_MAX_AGENTS, size) ? SIZE_MAX_AGENTS[size as keyof typeof SIZE_MAX_AGENTS] : null;
};

/** A wiki page's text as it is (line endings kept), never through a link; null when it does not exist. */
function readWikiPage(wikiRoot: string, rel: string) {
  const link = symlinkInChain(wikiRoot, rel.split('/'));
  if (link) throw new CliError(`${link} is a symbolic link or junction, so it is not read or written through`, 1);
  const file = path.join(wikiRoot, ...rel.split('/'));
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, 'utf8');
  const text = normalizeText(raw);
  const { data, body, error } = parseFrontmatter(text);
  return { rel, file, style: textStyle(raw), text, head: text.slice(0, text.length - body.length), body, data: data ?? {}, error };
}

/** A wiki page read for context only: null when it is missing, a link or unreadable. */
function contextPage(wikiRoot: string, rel: string) {
  try {
    return readWikiPage(wikiRoot, rel);
  } catch {
    return null;
  }
}

function writeWikiPage(page: NonNullable<ReturnType<typeof readWikiPage>>, body: string) {
  const text = page.head + body;
  writeFileSync(page.file, styled(text, page.style));
}

/** Headings outside fenced code: `{ i, level, title }`. */
function headingsOf(lines: string[]) {
  const out: Array<{ i: number; level: number; title: string }> = [];
  let fence: string | null = null;
  lines.forEach((l, i) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(l);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      return;
    }
    if (fence) return;
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (h) out.push({ i, level: h[1].length, title: h[2] });
  });
  return out;
}

/** A section's text (`## Heading` up to the next heading of the same or a higher level), comments out; null when absent. */
function mdSection(text: string | null, heading: string) {
  if (!text) return null;
  const lines = normalizeText(text).replace(/<!--[\s\S]*?-->/g, '').split('\n');
  const heads = headingsOf(lines);
  const at = heads.findIndex((h) => h.level >= 2 && h.title.toLowerCase() === heading.toLowerCase());
  if (at < 0) return null;
  const next = heads.slice(at + 1).find((h) => h.level <= heads[at].level);
  return lines.slice(heads[at].i + 1, next ? next.i : lines.length).join('\n').trim();
}

/** A context section for the brief: TODO(pixelriver) lines out, cut to a size; "(not filled)" when nothing real is left. */
function contextText(raw: string | null) {
  if (raw === null) return null;
  const lines = raw.split('\n').filter((l) => !/TODO\(pixelriver\)/.test(l));
  const real = lines.filter((l) => l.trim() && !/^\s*\|/.test(l));
  const table = lines.filter((l) => /^\s*\|/.test(l) && !/^\s*\|[\s:|-]*\|\s*$/.test(l));
  if (!real.length && table.length <= 1) return '(not filled)';
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return text.length > 2000 ? `${text.slice(0, 2000).replace(/\n[^\n]*$/, '')}\n… (cut: read the page)` : text;
}

/** A changed file's names a wiki page may cite it by: its path and its file name (when that is distinctive). */
function citeNames(file: string) {
  const p = toPosix(file).replace(/^\.\//, '');
  const base = p.split('/').pop() ?? p;
  return [...new Set([p, ...(base.length >= 5 && /\.[a-z0-9]+$/i.test(base) ? [base] : [])])];
}

/** The changed files a text cites, by path or file name (case-insensitive, not inside a longer name). */
function citedIn(text: string, files: string[]) {
  const low = text.toLowerCase();
  return files.filter((f) => citeNames(f).some((n) => {
    const needle = n.toLowerCase();
    for (let at = low.indexOf(needle); at >= 0; at = low.indexOf(needle, at + 1)) {
      const before = low[at - 1] ?? ' ';
      const after = low[at + needle.length] ?? ' ';
      // a name inside a longer path still counts ("scenes/PlayScene.ts" cites PlayScene.ts), inside a longer name not
      if (!/[\w.-]/.test(before) && !/[\w-]/.test(after)) return true;
    }
    return false;
  }));
}

/**
 * The learnings (`### area: title` entries of learnings.md) and decision records (decisions/*.md) that cite a changed
 * file, as brief lines: what a reviewer should know before judging those files (a change that breaks one is a finding).
 * @param files project-relative changed files
 */
export function wikiNotesFor(wikiRoot: string, files: string[]): string[] {
  const out: string[] = [];
  if (!files.length) return out;
  const learnings = contextPage(wikiRoot, 'learnings.md');
  if (learnings && !learnings.error) {
    const offset = learnings.head ? learnings.head.split('\n').length - 1 : 0;
    const lines = learnings.body.split('\n');
    const heads = headingsOf(lines);
    heads.forEach((h, k) => {
      if (h.level !== 3) return;
      const end = heads.slice(k + 1).find((x) => x.level <= 3)?.i ?? lines.length;
      const cited = citedIn(lines.slice(h.i, end).join('\n'), files);
      if (cited.length) out.push(`- \`learnings.md:${offset + h.i + 1}\` "${cellText(h.title, 160)}" cites ${cited.slice(0, 3).map((f) => `\`${f}\``).join(', ')}`);
    });
  }
  let decisions: string[] = [];
  try {
    decisions = readdirSync(path.join(wikiRoot, 'decisions')).filter((n) => /\.md$/i.test(n) && !/^(?:index|_template)\.md$/i.test(n)).sort();
  } catch {
    decisions = [];
  }
  for (const name of decisions) {
    const pg = contextPage(wikiRoot, `decisions/${name}`);
    if (!pg || pg.error) continue;
    const cited = citedIn(pg.body, files);
    if (!cited.length) continue;
    const title = typeof pg.data.title === 'string' && pg.data.title.trim() ? pg.data.title.trim() : name.replace(/\.md$/i, '');
    const status = typeof pg.data.status === 'string' ? ` (${pg.data.status})` : '';
    out.push(`- \`decisions/${name}\` "${cellText(title, 160)}"${status} cites ${cited.slice(0, 3).map((f) => `\`${f}\``).join(', ')}`);
  }
  return out.length > MAX_WIKI_NOTES ? [...out.slice(0, MAX_WIKI_NOTES), `- … ${out.length - MAX_WIKI_NOTES} more: search the wiki for the changed files' names`] : out;
}

/** Owning wiki sections named per changed file, and changed files listed, in the brief. */
const OWNERS_PER_FILE = 3;
const OWNED_FILES_MAX = 30;

/**
 * The wiki sections that own each changed file (wiki-owners.mts: tuning rows, pixelriver_code globs, the architecture
 * map, direct citations), as `{ file, owners: [{ page, section, line, reason }] }`.
 * @param files project-relative changed files
 */
export function wikiOwnersFor(root: string, files: string[]) {
  const index = ownerIndex(root);
  return files.map((file) => ({ file, owners: ownersFrom(index, root, file).owners }));
}

/**
 * The brief's "Wiki notes on the changed files": the wiki sections that own them (`owners`, wikiOwnersFor), then the
 * learnings and decision records that cite them (wikiNotesFor). An owner lookup that throws is a packet warning that
 * names the error; the notes then hold the learnings and decisions only.
 * @param warnings the packet's warnings
 */
function wikiNotesText(root: string, wikiRoot: string, files: string[], owners: (root: string, files: string[]) => Array<{ file: string; owners: Array<{ page: string; section?: string | null; line?: number | null; reason?: string }> }>, warnings: string[]): string {
  const out = [];
  if (files.length) {
    let owned: ReturnType<typeof owners> = [];
    try {
      owned = owners(root, files).filter((o) => o.owners.length);
    } catch (err) {
      warnings.push(`the wiki's owner index failed (${String(errorMessage(err) ?? err).split(/\r?\n/)[0]}): the brief names no wiki section that owns a changed file (pixelriver wiki owners <file> shows them)`);
    }
    const wikiRel = toPosix(path.relative(root, wikiRoot)) || '.';
    for (const o of owned.slice(0, OWNED_FILES_MAX)) {
      const top = o.owners.slice(0, OWNERS_PER_FILE).map((w) => `\`${wikiRel}/${w.page}${w.line ? `:${w.line}` : ''}\`${w.section ? ` § ${cellText(w.section, 120)}` : ''}${w.reason ? ` (${cellText(w.reason, 200)})` : ''}`);
      out.push(`- \`${o.file}\` is owned by ${top.join('; ')}`);
    }
    if (owned.length > OWNED_FILES_MAX) out.push(`- … ${countOf(owned.length - OWNED_FILES_MAX, 'more owned file')}: pixelriver wiki owners <file>`);
  }
  out.push(...wikiNotesFor(wikiRoot, files));
  return out.length ? out.join('\n') : 'No wiki section owns a changed file, and no learning or decision record cites one.';
}

const cellText = (s: unknown, max = 300) =>
  String(s ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/<!--/g, '<!- -')
    .replace(/TODO\(pixelriver\)/gi, 'TODO (pixelriver)')
    .replace(/\|/g, '\\|')
    .trim()
    .slice(0, max);
/** A table row's cells as written (escaped pipes kept), so a closed row can be written back unchanged. */
const rawCells = (row: string) => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const splitCells = (row: string) => rawCells(row).map((c) => c.replace(/\\\|/g, '|'));

/**
 * How a review ran, as one line: "workflow, 7 agents" or "subagents, 5 agents (fallback: workflows not opted in)".
 */
export function orchestrationText(o: { mode: string; agents: number; fallbackReason?: string | null } | null | undefined) {
  if (!o) return 'not recorded';
  const mode = o.mode === 'single' ? 'single agent' : o.mode;
  return `${mode}, ${o.agents} agent${o.agents === 1 ? '' : 's'}${o.fallbackReason ? ` (fallback: ${o.fallbackReason})` : ''}`;
}

/**
 * The `## Correctness review <n>` sections of tech/verification.md's body: the reviewed range (as written), the lenses
 * that gave no answer (`notCovered`, lens ids from the "Not covered:" lines), how it ran (`orchestration`, from the
 * "Ran as:" line, else null) and the table rows `{ id, severity, title, status, scenario, cells }` (scenario null
 * until fixed; `cells` as written).
 */
export function parseReviewSections(body: string) {
  const lines = normalizeText(body).split('\n');
  const heads = headingsOf(lines);
  const out: ReviewSection[] = [];
  heads.forEach((h, k) => {
    const m = h.level === 2 ? SECTION_RE.exec(h.title) : null;
    if (!m) return;
    const next = heads.slice(k + 1).find((x) => x.level <= 2);
    const sec = lines.slice(h.i + 1, next ? next.i : lines.length);
    const reviewed = sec.map((l) => REVIEWED_RE.exec(l)).find(Boolean);
    const notCovered = (sec.map((l) => NOT_COVERED_RE.exec(l)?.[1]).filter(Boolean) as string[]).map((t) => LENSES.find((x) => x.title.toLowerCase() === t.toLowerCase() || x.id === t.toLowerCase())?.id ?? t);
    const ran = sec.map((l) => RAN_AS_RE.exec(l)).find(Boolean);
    const orchestration = ran ? { mode: ran[1].toLowerCase(), agents: Number(ran[2]), fallbackReason: ran[3]?.trim() || null } : null;
    const rows = [];
    let inTable = false;
    for (const l of sec) {
      if (!/^\s*\|/.test(l)) {
        inTable = false;
        continue;
      }
      const cells = splitCells(l);
      if (/^id$/i.test(cells[0])) {
        inTable = true;
        continue;
      }
      if (!inTable || cells.every((c) => /^:?-*:?$/.test(c)) || !cells[0]) continue;
      const scen = (cells[4] ?? '').replace(/`/g, '').trim();
      rows.push({ id: cells[0], severity: (cells[1] ?? '').toLowerCase(), title: cells[2] ?? '', status: (cells[3] ?? '').toLowerCase(), scenario: /^(?:|—|–|-|n\/a)$/i.test(scen) ? null : scen, cells: rawCells(l) });
    }
    out.push({ round: Number(m[1]), line: h.i, from: reviewed?.[1] ?? null, to: reviewed?.[2] ?? null, notCovered: [...new Set(notCovered)], orchestration, rows });
  });
  return out;
}

/** Put the section for `round` in place: replacing its own, after the last earlier review, else before the done audit. */
function placeReviewSection(body: string, round: number, sectionLines: string[]) {
  const lines = normalizeText(body).split('\n');
  const heads = headingsOf(lines);
  const reviews = heads.filter((h) => h.level === 2 && SECTION_RE.test(h.title)).map((h) => ({ ...h, round: Number(SECTION_RE.exec(h.title)![1]) }));
  const endOf = (i: number) => heads.find((h) => h.i > i && h.level <= 2)?.i ?? lines.length;
  const own = reviews.find((r) => r.round === round);
  if (own) {
    lines.splice(own.i, endOf(own.i) - own.i, ...sectionLines, '');
    return lines.join('\n');
  }
  const earlier = reviews.filter((r) => r.round < round).at(-1);
  const later = reviews.find((r) => r.round > round);
  const anchor = heads.find((h) => h.level === 2 && /^(?:done audit|known flaky areas|open questions)\b/i.test(h.title));
  const at = earlier ? endOf(earlier.i) : later ? later.i : anchor ? anchor.i : null;
  if (at === null) return `${lines.join('\n').replace(/\s*$/, '')}\n\n${sectionLines.join('\n')}\n`;
  lines.splice(at, 0, ...sectionLines, '');
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------------- rounds on disk

const roundDir = (root: string, n: number) => path.join(root, REVIEW_DIR, `r${n}`);
const rel = (root: string, f: string) => toPosix(path.relative(root, f)) || f;

/** The rounds under .pixelriver/review/: `{ round, dir, packet, result }` (file paths or null), ascending. */
function diskRounds(root: string) {
  let names: string[] = [];
  try {
    names = readdirSync(path.join(root, REVIEW_DIR), { withFileTypes: true }).filter((d) => d.isDirectory() && /^r\d{1,2}$/.test(d.name)).map((d) => d.name);
  } catch {
    names = [];
  }
  return names
    .map((n) => {
      const round = Number(n.slice(1));
      const dir = roundDir(root, round);
      const f = (name: string) => (existsSync(path.join(dir, name)) ? path.join(dir, name) : null);
      return { round, dir, packet: f('packet.json'), result: f('result.json') };
    })
    .filter((r) => r.round >= 1)
    .sort((a, b) => a.round - b.round);
}

/** A result.json parsed as an object, or null (missing, not JSON); never fails. */
function readResultLoose(file: string | null | undefined) {
  if (!file) return null;
  try {
    const r = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return r && typeof r === 'object' && !Array.isArray(r) ? r : null;
  } catch {
    return null;
  }
}

/** The lens ids a result says gave no answer, or null when it has no `lenses` list. */
const diedIn = (result: { lenses?: unknown } | null | undefined) => (Array.isArray(result?.lenses) ? [...new Set(result.lenses.filter((l) => l && l.status === 'died').map((l) => String(l.id)))] : null);

/**
 * Every round with a review range: logged on the page, or a result not logged yet, ascending. `died` lists the lenses
 * that gave no answer (from result.json when it says, else the page's "Not covered:" lines): a round with a dead lens
 * does not cover its range (in a usage halt every agent dies together, so this is the common failure, not an edge
 * case). `relog`: result.json was rechecked to full coverage after the page was written.
 */
function coverageRounds(logged: ReviewSection[], disk: DiskRound[]) {
  const out: Array<{ round: number; from: string | null; to: string | null; died: string[]; logged: boolean; relog: boolean }> = [];
  for (const sec of logged) {
    const d = disk.find((x) => x.round === sec.round);
    const fromResult = diedIn(readResultLoose(d?.result));
    const died = fromResult ?? sec.notCovered;
    out.push({ round: sec.round, from: sec.from, to: sec.to, died, logged: true, relog: Boolean(sec.notCovered.length && fromResult && !fromResult.length) });
  }
  for (const d of disk) {
    if (!d.result || logged.some((s) => s.round === d.round)) continue;
    const r = readResultLoose(d.result);
    const ok = (sha: unknown) => (typeof sha === 'string' && SHA_RE.test(sha) ? sha : null);
    out.push({ round: d.round, from: ok(r?.range?.from), to: ok(r?.range?.to), died: diedIn(r) ?? [], logged: false, relog: false });
  }
  return out.sort((a, b) => a.round - b.round);
}

const lensTitle = (id: string) => LENSES.find((l) => l.id === id)?.title ?? id;

function readJsonFile(file: string, label: string) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    fail(`${label}: cannot read it (${errorCode(err) ?? errorMessage(err)})`, 1);
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    return fail(`${label} is not valid JSON (${errorMessage(err)}): write it again from the workflow's returned result`, 1);
  }
}

/** A result file read and checked; never throws for a bad shape (the errors come back). */
function loadResult(file: string, round: number, root: string) {
  const label = rel(root, file);
  const result = readJsonFile(file, label);
  return { result, errors: validateResult(result, { round }).errors.map((e) => `${label}: ${e}`) };
}

// ------------------------------------------------------------------------------------------------- result.json

/**
 * What is wrong with an orchestration record `{ mode, agents, fallbackReason }`: mode workflow, subagents or
 * single; agents a positive integer (1 for a single agent); a fallback reason for anything but a workflow.
 */
export function orchestrationErrors(o: any): string[] {
  return orchestrationProblems(o);
}

/**
 * Check a result against the fixed shape: `{ round, range: { from, to }, findings: [{ id, severity, file, line, title,
 * scenario, evidence, status, skeptics: [{ verdict, reason }] }], counts }`, plus the optional `lens` per finding,
 * `lenses`, `notes` and `orchestration`. Every status must follow from its skeptics (decideFinding), so a dead skeptic can never be
 * counted as a refutation, and the counts must add up.
 */
export function validateResult(r: any, { round }: { round?: number } = {}): { errors: string[] } {
  // the rules live in review-workflow.mts resultErrors, which both workflows embed and run before any reviewer starts
  return { errors: resultErrors(r, round) };
}

// ------------------------------------------------------------------------------------------------- the packet

const short = (sha: unknown) => String(sha ?? '').slice(0, 10);

/** How a reviewer reads the diff: the summary, then file by file (a first review's whole diff can be megabytes). */
function diffSteps(ctx: ReviewCtx) {
  const git = ctx.gitC;
  return [
    `Start with the summary, then read the diff file by file, the largest code files first, so no output is cut off:`,
    `  ${git} diff --stat=200 ${ctx.from}..${ctx.to} --relative -- ${ctx.codeSpecText}`,
    `  ${git} diff ${ctx.from}..${ctx.to} --relative -- <file>`,
    `(The whole diff at once, when it is small: ${git} diff ${ctx.from}..${ctx.to} --relative -- ${ctx.codeSpecText}.)`,
    ...(ctx.leftOut.length ? [`${countOf(ctx.leftOut.length, 'large data, licence or minified file')} ${ctx.leftOut.length === 1 ? 'is' : 'are'} left out of that diff (the brief lists them).`] : []),
  ];
}

/** The robustness lens's data check: the large text data files left out of the diff, read by their head only. */
function dataCheck(ctx: ReviewCtx) {
  const data = ctx.leftOut.filter((f) => f.kind === 'data');
  if (!data.length) return [];
  return [
    `Large text data files left out of the diff (your data check): ${data.slice(0, 12).map((f) => `${f.file} (+${f.added} -${f.removed})`).join(', ')}${data.length > 12 ? `, … (${data.length} in all, in the brief)` : ''}. Check how the game loads each one (line endings: a Windows clone checks text files out CRLF; a missing, renamed or wrongly cased path; the format the loader expects) without reading it whole: ${ctx.gitC} show ${ctx.to}:./<file> | head -n 40, and the loader's code.`,
  ];
}

function finderPrompt(lens: { id: string; title: string }, ctx: ReviewCtx) {
  const mine = FOCUS_CHECKLIST.filter((c) => c.lens === lens.id).map((c) => `- ${c.text}`);
  return [
    FRESH_JUDGE.instructions,
    `You are a read-only correctness reviewer of a game, lens "${lens.title}". ${READ_ONLY}`,
    '',
    `Game folder: ${ctx.root}`,
    `Read the brief first (the game's win and lose rules, controls, stages, and the whole focus checklist): ${ctx.brief}`,
    `Review the changes in ${rangeNoun(ctx.from)} ${short(ctx.from)}..${short(ctx.to)} (${ctx.why}). ${diffSteps(ctx)[0]}`,
    ...diffSteps(ctx).slice(1),
    `Judge the code as of commit ${short(ctx.to)} (${ctx.gitC} show ${ctx.to}:./<file>), not the working tree: the builder keeps working while you review. Read the surrounding code a change touches, not only the changed lines.`,
    '',
    `Your part of the checklist (${lens.title}):`,
    ...mine,
    ...(lens.id === 'robustness' ? dataCheck(ctx) : []),
    'Other lenses own the rest; report anything severe you see anyway. The brief\'s "Wiki notes on the changed files" names the learnings and decisions that cite these files: a change that breaks one is a finding.',
    '',
    `Report only real defects a player can hit, each with a concrete scenario: the inputs and states that lead to the wrong behaviour (e.g. "on a gamepad, open the shop and press A on Buy: nothing happens, because the pad table has no buy entry"). ${NOT_FINDINGS}`,
    `For each finding: severity (${SEVERITY_TEXT}), the file and line at ${short(ctx.to)} (file "(none)" and line 0 when no file applies, e.g. a promise in the scope that no code keeps), a short title, the scenario, and the evidence (the code lines and why they do it). Fill every field.`,
    `Your notes file (partial results): ${ctx.notesDir}/find-${lens.id}.md: append each finding there as you find it, so a run that dies keeps what you found; your answer is still the full list.`,
    `At most ${ctx.maxPerLens} findings, the most severe first; no finding is a fine answer. Time box: about ${ctx.finderMinutes} minutes; answer with what you have when it ends.`,
  ].join('\n');
}

const SKEPTIC_ANGLES = Object.freeze([
  { id: 'trace', text: 'Trace the code. Follow the path the finding names at that commit: does the code really do that? Look for a guard, an early return, a reset or a handler elsewhere that prevents it (search the whole game source for the names involved).' },
  { id: 'player', text: 'Play it through. Walk the scenario as the player, step by step, through the code at that commit (input, handler, state change, what is shown): does each step happen as the finding says? Is the behaviour intended by the brief (win and lose, controls)?' },
]);

function skepticPrompt(angle: { id: string; text: string }, ctx: ReviewCtx) {
  return [
    FRESH_JUDGE.instructions,
    `You are an independent skeptic checking findings of a read-only correctness review of a game. ${READ_ONLY}`,
    '',
    `Game folder: ${ctx.root}. The brief (rules, controls, stages): ${ctx.brief}`,
    `The review judges commit ${short(ctx.to)}: read code with ${ctx.gitC} show ${ctx.to}:./<file>, and the change to a file with ${ctx.gitC} diff ${ctx.from}..${ctx.to} --relative -- <file> (the files: ${ctx.gitC} diff --stat=200 ${ctx.from}..${ctx.to} --relative -- ${ctx.codeSpecText})`,
    `Your angle: ${angle.text}`,
    `Try to refute each finding below on its own, with evidence. Refute only when you can show it: quote the code (file:line at ${short(ctx.to)}) that prevents the scenario, or the brief or wiki line that makes the behaviour intended. If you cannot show that, your verdict is confirmed. A fix made after ${short(ctx.to)} in the working tree is not a refutation (say "confirmed, fixed after ${short(ctx.to)}"); a duplicate of another finding is not a refutation either.`,
    'Answer one verdict per finding id (confirmed or refuted), each with a reason of at most 3 sentences with file:line. Leave out a finding you did not get to: it stays unverified, never a refutation. Your time box comes with your findings; answer with what you have when it ends.',
  ].join('\n');
}

/**
 * The result.json example in the brief: this round's own range, one finding, `lenses` and `notes` as lists. It is a
 * valid result (resultErrors finds nothing in it; a test keeps it so), so copying its shape can never fail at logging.
 */
export function exampleResult(round: number, range: { from: string; to: string }) {
  return {
    round,
    range: { from: range.from, to: range.to },
    findings: [{
      id: `R${round}-01`, severity: 'major', file: 'src/game.ts', line: 42, title: 'Banking any book in the last wing wins without the Codex',
      scenario: 'Reach wing 3, bank one optional book: the victory card shows.', evidence: 'game.ts:42 `if (wing === 3 && banked >= 1) win()`',
      status: 'kept', skeptics: [{ verdict: 'confirmed', reason: 'no other check before win()' }, { verdict: 'refuted', reason: '…' }], lens: 'rules',
    }],
    counts: { findings: 1, kept: 1, refuted: 0, unverified: 0 },
    lenses: [{ id: 'rules', status: 'ok', findings: 1 }],
    notes: [],
    orchestration: { mode: 'subagents', agents: 6, fallbackReason: 'workflows not opted in' },
  };
}

/**
 * The empty result of a round (result-template.json): valid as it is, filled in by the subagents and single-agent
 * versions. It has no `orchestration`: only the run that happened can say how it ran.
 */
export function resultTemplate(round: number, range: { from: string; to: string }) {
  return { round, range: { from: range.from, to: range.to }, findings: [], counts: { findings: 0, kept: 0, refuted: 0, unverified: 0 }, lenses: [], notes: [] };
}

function resultShape(round: number, range: { from: string; to: string }) {
  return [
    '```json',
    JSON.stringify(exampleResult(round, range), null, 2),
    '```',
  ];
}

/** A prompt file of the round (prompts/<name>), as an absolute POSIX path for agents. */
const promptPath = (outDir: string, name: string) => toPosix(path.join(outDir, 'prompts', name));

/**
 * brief.md: how to run it (workflow, subagents, single agent), the range, the changed files, the game and the wiki notes
 * on the changed files, the checklist, the rules, result.json, and the subagents and single-agent versions.
 */
function briefMarkdown(p: Packet, ctx: ReviewCtx, context: Array<{ page: string; heading: string; text: string | null; missing: string }>, wikiNotes: string) {
  const diff = `${ctx.gitC} diff ${ctx.from}..${ctx.to} --relative -- ${ctx.codeSpecText}`;
  const stat = `${ctx.gitC} diff --stat=200 ${ctx.from}..${ctx.to} --relative -- ${ctx.codeSpecText}`;
  const MAX_ROWS = 80;
  const files = [...p.files].sort((a, b) => b.added + b.removed - (a.added + a.removed));
  const pr = (name: string) => `\`${promptPath(p.outDir, name)}\``;
  const lines = [
    `# Correctness review: round ${p.round}`,
    '',
    `Made by \`pixelriver review packet --round ${p.round}\` at ${p.at}. ${isEmptyTree(p.range.from) ? "Range from git's empty tree (before the first commit) to a commit," : 'Commit range'} \`${short(p.range.from)}..${short(p.range.to)}\` (${p.since.why}): ${countOf(p.files.length, 'changed file')}, +${p.added} -${p.removed} lines, in ${p.paths.join(', ')}.`,
    '',
    `This review is read-only: no reviewer edits, builds, installs, commits or changes git state (diff, show, log, grep and reading files only). It judges the code at \`${short(p.range.to)}\`: the builder keeps working meanwhile, so a fix made after \`${short(p.range.to)}\` is not a refutation. Every agent appends its partial results to its own notes file in \`${ctx.notesDir}/\` as it goes, so a run that dies keeps what it found.`,
    '',
    '## Run it',
    '',
    FRESH_JUDGE.instructions,
    'Start each lens and skeptic in its own session. For a recheck give only the assigned finding and supporting evidence. Keep earlier verdicts, results and notes with the host.',
    '',
    `Use the strongest of these your tools allow, and keep building while it runs (about ${ctx.minutes} minutes, at most ${p.maxAgents} agents):`,
    '',
    `1. A workflow tool, when the user opted in to multi-agent workflows or typed the command: this round's script \`${p.workflow}\` as \`scriptPath\`, or the plugin workflow \`pixelriver:review\` with args \`{"packet": "${toPosix(p.outDir)}", "round": ${p.round}}\`. It returns the result, with how it ran: \`pixelriver review log --round ${p.round} --from <the workflow's output file>\` checks it and writes \`${p.result}\`. A workflow tool the user has not opted in to: describe the review and its cost and ask, as the tool's own text says, or use 2.`,
    '2. A subagent tool (spawn, subagent or task) and no workflow: "Subagents version" below.',
    '3. No subagent tool: "Single-agent version" below.',
    '',
    `Then \`pixelriver review log --round ${p.round}\` (\`--from\` after a workflow). Fix each kept finding with a regression scenario that fails without the fix, and mark it: \`pixelriver review log --round ${p.round} --fixed <id> --scenario <name>\`; a regression of another kind (a unit test, a standalone browser or boot script, a device check): \`pixelriver review fix <id> --regression <kind:ref>\`. A fix nothing can drive: \`--fixed <id> --unscriptable "<why>" --evidence <file:line>\`; a finding measurement disproved: \`--fixed <id> --not-a-defect "<measured evidence>"\`.`,
    '',
  ];
  if (p.warnings.length || p.notes.length) lines.push('## Notes', '', ...p.warnings.map((w) => `- Warning: ${w}`), ...p.notes.map((n) => `- ${n}`), '');
  lines.push('## Changed files', '', `The diff: \`${diff}\``, '', '| File | Added | Removed |', '|---|---|---|');
  for (const f of files.slice(0, MAX_ROWS)) lines.push(`| \`${cellText(f.file, 200)}\` | +${f.added} | -${f.removed} |`);
  if (files.length > MAX_ROWS) lines.push('', `${countOf(files.length - MAX_ROWS, 'more file')} with fewer changed lines: see the diff.`);
  if (p.binary) lines.push('', `${countOf(p.binary, 'binary file')} changed too (not listed).`);
  if (p.leftOut.length) {
    const kinds = { data: `text data, ${BULK_LINES}+ changed lines`, licence: 'licence', minified: 'minified' };
    lines.push('', `Left out of the finders' diff (the robustness lens checks how the data files load, by their head): ${p.leftOut.slice(0, 20).map((f) => `\`${cellText(f.file, 200)}\` (${kinds[f.kind]})`).join(', ')}${p.leftOut.length > 20 ? `, and ${p.leftOut.length - 20} more` : ''}.`);
  }
  lines.push('', '## The game (from the wiki)', '');
  for (const c of context) lines.push(`### ${c.heading} (${c.page})`, '', c.text ?? c.missing, '');
  lines.push('## Wiki notes on the changed files', '', 'The wiki sections that own the changed files, and the learnings and decision records that cite them: a change that breaks one is a finding.', '', wikiNotes, '');
  lines.push('## Focus checklist', '', 'Every lens reads the whole diff and owns part of this list.', '');
  for (const lens of LENSES) {
    lines.push(`**${lens.title}** (lens \`${lens.id}\`)`, '');
    for (const c of FOCUS_CHECKLIST.filter((x) => x.lens === lens.id)) lines.push(`- ${c.text}`);
    lines.push('');
  }
  lines.push(
    '## What counts as a finding',
    '',
    '- A real defect a player can hit, with a concrete scenario: the inputs and states that lead to the wrong behaviour.',
    `- Severity: ${SEVERITY_TEXT}.`,
    `- ${NOT_FINDINGS}`,
    `- Each finding: severity, the file and line at \`${short(p.range.to)}\`, a short title, the scenario and the evidence (the code and why it does that). At most ${ctx.maxPerLens} per lens.`,
    '',
    '## Skeptics',
    '',
    'Two independent skeptics try to refute each finding, each from its own angle. Skeptic 2 runs only when skeptic 1 did not confirm the finding (a confirmation keeps it either way), and one skeptic agent may check several findings, each on its own:',
    '',
    ...SKEPTIC_ANGLES.map((a, i) => `${i + 1}. ${a.text}`),
    '',
    `A skeptic refutes only with evidence: the code (file:line at \`${short(p.range.to)}\`) that prevents the scenario, or the brief or wiki line that makes it intended. A finding is kept unless both skeptics refute it; a skeptic that gave no answer is "unverified", never a refutation.`,
    '',
    '## result.json',
    '',
    `Write \`${p.result}\` in this shape (\`pixelriver review log\` checks it and refuses anything else; the workflows check it before any reviewer starts):`,
    '',
    ...resultShape(p.round, p.range),
    '',
    `- \`notes\` is a list of strings (\`[]\` when there are none), never one string; \`lenses\` and \`findings\` are lists too. \`${toPosix(path.join(p.outDir, RESULT_TEMPLATE))}\` is this round's empty result in this shape (checked when the packet was made): copy it to \`${toPosix(path.join(ctx.notesDir, RESULT_DRAFT))}\` before the reviewers start, fill it in as findings and verdicts come in, and write result.json from it at the end (never an empty result.json early: a review that dies would read as "no findings"). \`pixelriver review log --round ${p.round} --check --from <draft>\` checks a draft any time and logs nothing.`,
    `- \`range\`: from \`${p.range.from}\` to \`${p.range.to}\`. \`line\`: null when no line applies (a lens answers line 0 for that: write it as null, never 0).`,
    `- \`status\` follows from \`skeptics\`: kept when any skeptic confirmed it, refuted only when two refuted it, else unverified; a skeptic with no answer is \`{ "verdict": "unverified", "reason": "no answer" }\`, and a skeptic 2 not needed after a confirmation is \`{ "verdict": "unverified", "reason": "${NOT_NEEDED}" }\`.`,
    '- `orchestration`: how the review ran: `mode` workflow, subagents or single, `agents` (how many ran; 1 for a single agent), `fallbackReason` (why not a workflow, e.g. "workflows not opted in"; null for a workflow).',
    '- Optional: `lens` per finding, `lenses` (`[{ "id", "status": "ok"|"died", "findings" }]`) and `notes` (`["…"]`).',
    '',
    '## Subagents version (a subagent tool, no workflow)',
    '',
    `For an agent that can start subagents (spawn, subagent or task) but cannot run a workflow. You (the root) start read-only subagents, collect their answers and write result.json yourself: at most ${p.maxAgents} subagents in all, each with its time box and its own notes file.`,
    '',
    `0. Copy \`${RESULT_TEMPLATE}\` to \`${ctx.notesDir}/${RESULT_DRAFT}\` (your notes file: fill it as answers come in) and run \`pixelriver review log --round ${p.round} --check --from ${ctx.notesDir}/${RESULT_DRAFT}\` (it checks the shape and logs nothing), so the shape is right before any subagent starts.`,
    `1. Start the ${LENSES.length} lens subagents at once, one per prompt file: ${LENSES.map((l) => pr(`find-${l.id}.md`)).join(', ')}. Tell each: "Read <its prompt file> and follow it exactly; your notes file: ${ctx.notesDir}/find-<lens>.md (the one its prompt names); your time box: about ${ctx.finderMinutes} minutes; answer with JSON { "findings": [{ "severity", "file", "line", "title", "scenario", "evidence" }] }". Those files, where a halted lens's findings are looked for: ${LENSES.map((l) => `\`${ctx.notesDir}/find-${l.id}.md\``).join(', ')}. Give no other name.`,
    `2. Merge findings that describe the same bug (same file, lines at most 3 apart, titles sharing half their words); keep the more severe copy. Number them R${p.round}-01, R${p.round}-02, … most severe first. A lens's \`"line": 0\` (no line applies) is \`"line": null\` in result.json.`,
    `3. Skeptic 1 (${pr(`skeptic-${SKEPTIC_ANGLES[0].id}.md`)}) for every finding, several findings per subagent. Tell each: "Read <the prompt file> and follow it; your notes file: ${ctx.notesDir}/skeptic-1-<n>.md; your time box: about ${ctx.skepticMinutes} minutes per finding, at most ${ctx.minutes} in all; the findings: <id, severity, file, line, title, scenario and evidence only>; answer { "verdicts": [{ "id", "verdict", "reason" }] }".`,
    `4. Skeptic 2 (${pr(`skeptic-${SKEPTIC_ANGLES[1].id}.md`)}) the same way, only for the findings skeptic 1 did not confirm (refuted, or no answer). Skeptics 1 and 2 together: at most ${p.maxAgents - LENSES.length} subagents.`,
    '5. Each status follows the rule above. A subagent that died, or left a finding out, gives that finding "unverified", never a refutation.',
    `6. Write result.json (shape above) with \`"orchestration": { "mode": "subagents", "agents": <how many subagents ran>, "fallbackReason": "<why not a workflow>" }\` from your draft, then run \`pixelriver review log --round ${p.round}\`.`,
    '',
    '## Single-agent version (no subagent tool)',
    '',
    `Only a fresh, independent reviewer may run these steps in one separate session. The builder cannot fill this role. If that session is unavailable, leave the review pending. The reviewer is read-only except for result.json and its notes file \`${ctx.notesDir}/single.md\` (append each finding as you go).`,
    '',
    `0. Copy \`${RESULT_TEMPLATE}\` to \`${ctx.notesDir}/${RESULT_DRAFT}\` and run \`pixelriver review log --round ${p.round} --check --from ${ctx.notesDir}/${RESULT_DRAFT}\` (it checks the shape and logs nothing); fill the draft as you go.`,
    `1. Read this brief, then the diff: the summary first (\`${stat}\`), then file by file, the largest code files first (the whole diff: \`${diff}\`). Judge the code at \`${short(p.range.to)}\`.`,
    `2. Three passes over the whole diff, one per lens of the focus checklist, each listing up to ${ctx.maxPerLens} real defects (the rules above).`,
    '3. Merge findings that describe the same bug (same file, nearby lines, same failure); keep the more severe copy. A finding with no line has `"line": null`, never 0.',
    '4. A finder cannot be its own skeptic. Leave both skeptic slots unverified with reason "no answer". The host can request independent checks later with --recheck.',
    `5. Write result.json (shape above), with ids R${p.round}-01, R${p.round}-02, … (most severe first), each status from the rule, and \`"orchestration": { "mode": "single", "agents": 1, "fallbackReason": "<why no subagents>" }\`.`,
    `6. Run \`pixelriver review log --round ${p.round}\`.`,
    '',
  );
  return lines.join('\n');
}

/** The brief's context entry for one CONTEXT_SECTIONS row: a section's text, or the page's description (null heading). */
function contextEntry(wikiRoot: string, pageRel: string, heading: string | null) {
  const pg = contextPage(wikiRoot, pageRel);
  if (heading === null) {
    const d = pg && !pg.error && typeof pg.data.description === 'string' ? pg.data.description.replace(/\s+/g, ' ').trim() : '';
    return { page: pageRel, heading: 'Page description', text: d && !/TODO\(pixelriver\)/.test(d) ? d.slice(0, 600) : null, missing: `(no description in the frontmatter of ${pageRel})` };
  }
  return { page: pageRel, heading, text: pg ? contextText(mdSection(pg.body, heading)) : null, missing: `(no "## ${heading}" section on ${pageRel})` };
}

/**
 * Make (or, with `recheck`, re-make) a review round's packet in .pixelriver/review/r<n>/: brief.md, review-workflow.js (the
 * round's own Workflow script), prompts/*.md (one per lens and skeptic angle: what the plugin workflow and the
 * subagents version hand their agents), workflow-input.json (the plugin workflow's input, with its digest), an
 * empty notes/ folder for the agents' partial results, and packet.json. The range runs from `since` (else the end of
 * the last logged or recorded review, else the start of the history: the empty tree, so the first commit's own files
 * are in it) to HEAD. Returns `empty: true` (nothing written) when no game file changed in that range. `maxAgents`
 * caps one review run (default 9: the host's under-10 guideline); `owners` finds the wiki sections that own the
 * changed files (default wikiOwnersFor). Outside a PixelRiver project, or with no readable tech/verification.md (where
 * the review is logged), nothing is made.
 */
export function reviewPacket(opts: ReviewPacketOpts & { recheck?: false }): ReviewPacket | EmptyReviewPacket;
export function reviewPacket(opts: ReviewPacketOpts & { recheck: true }): RecheckPacket;
// generic only so that a call TypeScript refuses still types as its first signature, not as the intersection of all three
export function reviewPacket<O extends ReviewPacketOpts>(opts: O): ReviewPacket | EmptyReviewPacket | RecheckPacket;
export function reviewPacket({ cwd, round: wanted = null, since = null, paths: wantedPaths = null, recheck = false, minutes = DEFAULT_MINUTES, maxAgents = null, owners = wikiOwnersFor, now = new Date(), env = process.env }: ReviewPacketOpts): ReviewPacket | EmptyReviewPacket | RecheckPacket {
  if (wanted !== null && (!Number.isInteger(wanted) || wanted < 1 || wanted > MAX_ROUND)) usage(`--round must be an integer from 1 to ${MAX_ROUND}`);
  if (!Number.isInteger(minutes) || minutes < 2 || minutes > 120) usage('--minutes must be an integer from 2 to 120 (the whole review\'s time box)');
  if (maxAgents !== null && (!Number.isInteger(maxAgents) || maxAgents < MIN_AGENTS || maxAgents > MAX_AGENTS)) usage(`--max-agents must be an integer from ${MIN_AGENTS} to ${MAX_AGENTS} (the default ${DEFAULT_MAX_AGENTS} keeps a review under 10 agents)`);
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) {
    throw new CliError(`no pixelriver/project.json in ${root} or above: pixelriver review packet reviews a PixelRiver game and logs it on its wiki`, 1, { error: { code: 'not-a-project', fix: 'run it in the game folder, or pass --cwd <game folder>' } });
  }
  const git = gitIn(root, { env });
  const project = projectOf(root);
  const wikiRoot = wikiRootFor(root, project);
  const page = verificationPage(root, 'make the packet again');
  const logged = parseReviewSections(page.body);
  const disk = diskRounds(root);
  const withResult = disk.filter((d) => d.result).map((d) => d.round);
  const loggedRounds = logged.map((s) => s.round);
  const done = Math.max(0, ...withResult, ...loggedRounds);
  const round = wanted ?? (recheck ? Math.max(0, ...withResult) : done + 1);
  const outDir = roundDir(root, round);
  refuseLink(root, outDir);
  const files = { brief: path.join(outDir, 'brief.md'), result: path.join(outDir, 'result.json'), packetFile: path.join(outDir, 'packet.json') };
  // a recheck reads the same paths, and keeps the agent cap, its packet did
  let packetJson = null;
  if (recheck) {
    try {
      packetJson = JSON.parse(readFileSync(files.packetFile, 'utf8'));
    } catch {
      packetJson = null;
    }
  }
  const packetPaths = !wantedPaths && Array.isArray(packetJson?.paths) && packetJson.paths.length && packetJson.paths.every((x: unknown) => typeof x === 'string') ? packetJson.paths : null;
  const { paths, spec } = reviewPaths(root, wantedPaths ?? (packetPaths && !(packetPaths.length === 1 && packetPaths[0] === '.') ? packetPaths : null));
  // --max-agents, else the cap the rechecked packet had, else the recorded orchestration.size, else the default
  const kept = Number.isInteger(packetJson?.maxAgents) && packetJson.maxAgents >= MIN_AGENTS && packetJson.maxAgents <= MAX_AGENTS ? packetJson.maxAgents : null;
  // the size as the user's consent on this machine stands: a large size a cloned or copied project.json carries, and
  // nobody confirmed here, keeps the default cap (machine-record.mts)
  const sizeNotHere = unconfirmedConsents(root, project, { env }).includes('orchestration.size');
  const sized = maxAgents === null && kept === null ? sizeMaxAgents(grantedProject(root, project, { env })) : null;
  const agents = maxAgents ?? kept ?? sized ?? DEFAULT_MAX_AGENTS;
  const skepticMinutes = Math.max(1, Math.round(minutes / 5));
  const ctxBase = {
    root, gitC: `git -C ${shellPath(toPosix(root))}`, brief: files.brief, result: files.result, minutes, notesDir: toPosix(path.join(outDir, 'notes')),
    finderMinutes: Math.max(1, Math.round(minutes / 2)), skepticMinutes, maxPerLens: MAX_PER_LENS,
  };
  const promptFile = (name: string) => path.join(outDir, 'prompts', name);
  const metaFor = (suffix: string, description: string) => ({
    name: `pixelriver-correctness-review-r${round}${suffix}`,
    description,
    whenToUse: `Started by the game builder after pixelriver review packet; read-only except each agent's notes file; then pixelriver review log --round ${round} --from <this workflow's output file>`,
    phases: [
      { title: 'Find', detail: '3 read-only finder lenses over the diff' },
      { title: 'Verify', detail: 'skeptics try to refute each finding, several findings per agent; skeptic 2 only where skeptic 1 did not confirm' },
    ],
  });
  // inline: the round's own script carries every prompt; otherwise (the plugin workflow's input) the prompt files
  const configFor = (ctx: ReviewCtx, recheckBlock: unknown, inline: boolean) => ({
    // every path in POSIX form, as `dir` and the prompt files are: the packet reader copies the input character for
    // character, and a backslash path is one more escape to get wrong before the digest check
    round, range: { from: ctx.from, to: ctx.to }, root: toPosix(root), resultPath: toPosix(files.result), notesDir: ctx.notesDir, maxPerLens: MAX_PER_LENS, maxAgents: agents,
    minutes: ctx.minutes, skepticMinutes: ctx.skepticMinutes, noAnswer: NO_ANSWER, notNeeded: NOT_NEEDED, readOnly: READ_ONLY,
    lenses: LENSES.map((l) => ({ id: l.id, title: l.title, ...(inline ? { prompt: finderPrompt(l, ctx) } : { promptFile: toPosix(promptFile(`find-${l.id}.md`)) }) })),
    skeptics: SKEPTIC_ANGLES.map((a) => ({ id: a.id, ...(inline ? { prompt: skepticPrompt(a, ctx) } : { promptFile: toPosix(promptFile(`skeptic-${a.id}.md`)) }) })),
    recheck: recheckBlock,
  });
  // the prompt files, the notes folder, the plugin workflow's input (digest last) and the round's own script
  const writeRound = (ctx: ReviewCtx, recheckBlock: unknown, workflowFile: string, description: string) => {
    mkdirSync(path.join(outDir, 'prompts'), { recursive: true });
    mkdirSync(path.join(outDir, 'notes'), { recursive: true });
    for (const l of LENSES) writeFileSync(promptFile(`find-${l.id}.md`), `${finderPrompt(l, ctx)}\n`);
    for (const a of SKEPTIC_ANGLES) writeFileSync(promptFile(`skeptic-${a.id}.md`), `${skepticPrompt(a, ctx)}\n`);
    const input = { schema: 1, kind: recheckBlock ? 'recheck' : 'review', dir: toPosix(outDir), ...configFor(ctx, recheckBlock, false) };
    const inputFile = path.join(outDir, recheckBlock ? RECHECK_INPUT : WORKFLOW_INPUT);
    writeFileSync(inputFile, `${JSON.stringify({ ...input, digest: digestOf(input) }, null, 2)}\n`);
    writeFileSync(workflowFile, workflowScript({ meta: metaFor(recheckBlock ? '-recheck' : '', description), config: configFor(ctx, recheckBlock, true), version: getVersion() }));
    return inputFile;
  };

  if (recheck) {
    if (!round || !existsSync(files.result)) fail(`no result.json to recheck${round ? ` in ${rel(root, outDir)}` : ' under .pixelriver/review/'}: run the review first (pixelriver review packet), then log it (pixelriver review log --from <the workflow's output file> writes result.json)`, 1);
    const { result, errors } = loadResult(files.result, round, root);
    if (errors.length) fail(`${errors[0]}${errors.length > 1 ? ` (and ${errors.length - 1} more: pixelriver review log --round ${round} lists them)` : ''}`, 1);
    const lensesToRun = (result.lenses ?? []).filter((l) => l.status === 'died').map((l) => l.id).filter((id) => LENSES.some((l) => l.id === id));
    const slots = result.findings.filter((f) => f.status === 'unverified').reduce((n, f) => n + SKEPTIC_ANGLES.filter((_, k) => !['confirmed', 'refuted'].includes(f.skeptics[k]?.verdict)).length, 0);
    const base = { judging: FRESH_JUDGE, round, root, outDir, range: result.range, result: files.result, maxAgents: agents, recheck: { skeptics: slots, lenses: lensesToRun } };
    if (!lensesToRun.length && !slots) return { ...base, nothingToRecheck: true as const, workflow: null };
    // the same diff the round's finders read (a range git no longer has: the whole spec)
    const { leftOut, codeSpec } = diffScope(changedFiles(git, result.range.from, result.range.to, spec, { required: false }), spec);
    const ctx = { ...ctxBase, from: result.range.from, to: result.range.to, why: `the range of review ${round}${isEmptyTree(result.range.from) ? `; ${short(result.range.from)} is git's empty tree, before the first commit` : ''}`, leftOut, codeSpecText: codeSpec.map(shellWord).join(' ') };
    const workflow = path.join(outDir, 'recheck-workflow.js');
    const description = `PixelRiver correctness review ${round}, recheck of ${short(ctx.from)}..${short(ctx.to)}: re-runs ${countOf(slots, 'skeptic check')}${lensesToRun.length ? ` and the ${lensesToRun.join(', ')} lens` : ''} that gave no answer (read-only; several findings per skeptic agent), at most ${agents} agents; returns the result for pixelriver review log --round ${round} --from <this workflow's output file>`;
    const recheckBlock = { findings: result.findings, lenses: result.lenses ?? [], lensesToRun, notes: result.notes ?? [], orchestration: result.orchestration ?? null };
    ensureLocalDir(root); // .pixelriver/ stays git-ignored
    const input = writeRound(ctx, recheckBlock, workflow, description);
    return { ...base, workflow, input };
  }

  if (withResult.includes(round)) usage(`round ${round} already has a result (${rel(root, files.result)}): log it with pixelriver review log --round ${round}, re-run its dead skeptics with --recheck, or make the next packet with --round ${done + 1}`);
  if (loggedRounds.includes(round)) usage(`correctness review ${round} is already logged on ${VERIFICATION_PAGE}: make the next packet with --round ${done + 1}`);

  const warnings: string[] = [];
  const notes: string[] = [];
  // project!: a cap from orchestration.size needs a project (sizeMaxAgents(grantedProject(root, null)) is null)
  if (sized !== null && sized !== DEFAULT_MAX_AGENTS) notes.push(`At most ${sized} agents: pixelriver/project.json orchestration.size is ${project!.orchestration.size} (recorded with the user's consent); --max-agents sets another cap.`);
  if (project && sizeNotHere && maxAgents === null && kept === null) notes.push(`At most ${DEFAULT_MAX_AGENTS} agents: pixelriver/project.json orchestration.size is ${project.orchestration.size}, but the user has not given that consent on this machine (a cloned or copied project carries it): ask them, then pixelriver project set orchestration.size=large.`);
  // the rounds before this one, newest first: the newest that covers its range, and the dead-lens rounds after it
  const prior = coverageRounds(logged, disk).filter((r) => r.round < round && r.to).sort((a, b) => b.round - a.round);
  if (prior[0] && !prior[0].logged) warnings.push(`review ${prior[0].round} has a result that is not logged yet: run pixelriver review log --round ${prior[0].round}`);
  const coveredAt = prior.findIndex((r) => !r.died.length);
  const dead = prior.slice(0, coveredAt < 0 ? prior.length : coveredAt).filter((r) => r.died.length);
  // a review with no earlier one starts at the empty tree, not the first commit: a diff from the first commit leaves
  // out the files that commit added. A range start is that tree (a recorded review may start there) or a commit.
  const empty = git.emptyTree();
  const startOf = (ref: unknown) => (!ref ? null : String(ref).length >= 7 && empty.startsWith(String(ref).toLowerCase()) ? empty : git.sha(ref));
  /** `a` is at or before `b` in the history (the empty tree is before everything). */
  const atOrBefore = (a: string, b: string) => a === b || a === empty || (b !== empty && git.isAncestor(a, b));
  let from;
  let why;
  if (since !== null) {
    from = git.sha(since);
    if (!from) usage(`--since ${since}: not a commit in this repository`);
    why = `--since ${since}`;
  } else {
    // start at the oldest of: the covered round's end, and the start of each later round a dead lens left uncovered
    const starts = [
      ...(coveredAt >= 0 ? [{ sha: git.sha(prior[coveredAt].to), why: `from the end of correctness review ${prior[coveredAt].round}` }] : []),
      ...dead.map((r) => ({ sha: startOf(r.from), why: `from the start of correctness review ${r.round} (its ${r.died.join(', ')} ${r.died.length === 1 ? 'lens' : 'lenses'} gave no answer)` })),
    ].filter((s) => s.sha && atOrBefore(s.sha, git.head)) as Array<{ sha: string; why: string }>;
    const start = starts.find((s) => starts.every((o) => atOrBefore(s.sha, o.sha)));
    if (start) {
      from = start.sha;
      why = start.why;
    } else {
      from = empty;
      why = `${prior.length ? `from the start of the history: review ${prior[0].round}'s range is not in this history` : 'from the start of the history, the first commit\'s files included'}; ${short(empty)} is git's empty tree, before the first commit`;
    }
  }
  for (const r of dead) {
    const start = startOf(r.from);
    const recovered = Boolean(start && atOrBefore(from, start));
    warnings.push(`review ${r.round}'s ${r.died.join(', ')} ${r.died.length === 1 ? 'lens' : 'lenses'} never ran: ${recovered ? 'this packet re-covers its range' : `its range is not reviewed: pixelriver review packet --round ${r.round} --recheck, then pixelriver review log --round ${r.round}`}`);
  }
  const to = git.head;
  const at = isoDateTime(now);
  const uncommitted = uncommittedCount(git, spec);
  if (uncommitted) warnings.push(`${countOf(uncommitted, 'uncommitted change')} in ${paths.join(', ')} ${uncommitted === 1 ? 'is' : 'are'} not in this review (it reads commit ${short(to)}): commit them and make the packet again if they should be reviewed`);
  const emptyPacket = () => ({ judging: FRESH_JUDGE, round, at, root, outDir, empty: true as const, range: { from, to }, since: { ref: since ?? from, why }, paths, files: [], binary: 0, added: 0, removed: 0, leftOut: [], codeSpec: spec, uncommitted, warnings, notes, maxAgents: agents });
  if (from === to) return emptyPacket();
  const changed = changedFiles(git, from, to, spec);
  if (!changed.files.length && !changed.binary) return emptyPacket();
  const { leftOut, codeSpec } = diffScope(changed, spec);
  const risky = crlfRisk(git, changed.files.filter((f) => DATA_RE.test(f.file) && leftOutKind(f) !== 'licence').map((f) => f.file));
  if (risky.length) notes.push(`No eol=lf (or -text) rule in .gitattributes covers ${risky.slice(0, 4).map((f) => `\`${f}\``).join(', ')}${risky.length > 4 ? `, … (${risky.length} files)` : ''}: on Windows a fresh clone may check them out CRLF. Check that every loader strips \\r.`);

  const ctx = { ...ctxBase, from, to, why, leftOut, codeSpecText: codeSpec.map(shellWord).join(' ') };
  const p = {
    judging: FRESH_JUDGE,
    round, at, root, outDir, brief: files.brief, workflow: path.join(outDir, 'review-workflow.js'), input: path.join(outDir, WORKFLOW_INPUT), result: files.result, packetFile: files.packetFile,
    range: { from, to }, since: { ref: since ?? from, why }, paths, files: changed.files, binary: changed.binary, leftOut, codeSpec,
    added: changed.files.reduce((n, f) => n + f.added, 0), removed: changed.files.reduce((n, f) => n + f.removed, 0), uncommitted, warnings, notes, minutes, maxAgents: agents,
  };
  ensureLocalDir(root); // .pixelriver/ stays git-ignored (the owner index caches there too)
  const context = CONTEXT_SECTIONS.map(([pageRel, heading]) => contextEntry(wikiRoot, pageRel, heading));
  const wikiNotes = wikiNotesText(root, wikiRoot, changed.files.filter((f) => !leftOutKind(f)).map((f) => f.file), owners, warnings);
  // the result's shape is checked before any run: the brief's example and the round's empty result must pass the very
  // check pixelriver review log applies (a drift here would only show after a whole review)
  const template = resultTemplate(round, p.range);
  const shapeErrors = [...resultErrors(exampleResult(round, p.range), round), ...resultErrors(template, round)];
  if (shapeErrors.length) throw new CliError(`pixelriver review packet made a result example that its own check refuses (${shapeErrors.slice(0, 2).join('; ')}): this is a PixelRiver bug; nothing was written`, 1);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, RESULT_TEMPLATE), `${JSON.stringify(template, null, 2)}\n`);
  writeFileSync(files.brief, briefMarkdown(p, ctx, context, wikiNotes));
  const description = `PixelRiver correctness review ${round} of ${short(from)}..${short(to)}: 3 read-only finder lenses, then skeptics with several findings per agent (skeptic 2 only where skeptic 1 did not confirm; kept unless both refute it): at most ${agents} agents; returns the result for pixelriver review log --round ${round} --from <this workflow's output file>`;
  writeRound(ctx, null, p.workflow, description);
  writeFileSync(files.packetFile, JSON.stringify({ judging: FRESH_JUDGE, round, at, range: p.range, since: p.since, paths, codeSpec, files: p.files, leftOut, binary: p.binary, uncommitted, warnings, notes, maxAgents: agents, brief: files.brief, workflow: p.workflow, input: p.input, result: files.result }, null, 2) + '\n');
  return p;
}

/** The plugin workflow's args for a round, as the JSON a tool call takes. */
const workflowArgs = (p: { outDir: string; round: number }, recheck = false) => JSON.stringify({ packet: toPosix(p.outDir), round: p.round, ...(recheck ? { recheck: true } : {}) });

/** One-screen text for a packet. */
export function formatPacket(p: ReviewPacket | EmptyReviewPacket | RecheckPacket, cwd: string) {
  const r = (f: string) => toPosix(path.relative(cwd, f)) || f;
  if (p.nothingToRecheck) return `correctness review r${p.round}: nothing to recheck (every skeptic and lens gave an answer): pixelriver review log --round ${p.round}`;
  if (p.recheck) {
    return [
      `correctness review r${p.round} recheck -> ${r(p.workflow)}: re-runs what gave no answer: ${countOf(p.recheck.skeptics, 'skeptic check')}${p.recheck.lenses.length ? ` and the ${p.recheck.lenses.join(', ')} lens` : ''}`,
      `next: in the background, the Workflow tool with scriptPath "${p.workflow}" (it carries the findings), or the pixelriver:review workflow with args ${workflowArgs(p, true)}; it returns the result. No workflow: assign only those checks to new independent sessions. Keep previous answers with the host and merge the new ones into result.json`,
      `then: pixelriver review log --round ${p.round} --from <the workflow's output file> (it checks the result and rewrites ${r(p.result)}; without a workflow, no --from)`,
    ].join('\n');
  }
  const head = `correctness review r${p.round}`;
  const range = `${short(p.range.from)}..${short(p.range.to)}`;
  if (p.empty) return [`${head}: nothing to review: no change in ${p.paths.join(', ')} in ${range} (${p.since.why})`, ...p.warnings.map((w) => `warning: ${w}`)].join('\n');
  return [
    `${head} -> ${r(p.outDir)} (${range}, ${p.since.why}; ${countOf(p.files.length, 'file')}, +${p.added} -${p.removed}${p.binary ? `, ${p.binary} binary` : ''})`,
    `  brief: ${r(p.brief)}`,
    `  workflow: ${r(p.workflow)}`,
    ...p.warnings.map((w) => `warning: ${w}`),
    ...p.notes.map((n) => `note: ${n}`),
    `next: run it in the background and keep building (read-only agents; about ${p.minutes} minutes, at most ${p.maxAgents} agents): the Workflow tool with scriptPath "${p.workflow}", or the pixelriver:review workflow with args ${workflowArgs(p)} (a workflow needs the user's opt-in where the host asks for one). No workflow: brief.md "Subagents version"; no subagent tool: "Single-agent version".`,
    `then: pixelriver review log --round ${p.round} --from <the workflow's output file> (it checks the result and writes ${r(p.result)}; without a workflow, no --from)`,
  ].join('\n');
}

// ------------------------------------------------------------------------------------------------- log

/** tech/verification.md, where reviews are logged: fails when it is missing or its frontmatter does not parse. */
function verificationPage(root: string, then = 'log again') {
  const wikiRoot = wikiRootFor(root, projectOf(root));
  const page = readWikiPage(wikiRoot, VERIFICATION_PAGE);
  if (!page) fail(`${toPosix(path.relative(root, path.join(wikiRoot, ...VERIFICATION_PAGE.split('/'))))} is missing ("pixelriver init" restores it): the review is logged there`, 1);
  if (page.error) fail(`${VERIFICATION_PAGE}: its frontmatter does not parse (${page.error.message}): fix it, then ${then}`, 1);
  return page;
}

/** A round folder is never written through a symbolic link or junction below .pixelriver (paths.mts linkBelowScratch). */
function refuseLink(root: string, dir: string) {
  if (linkBelowScratch(dir)) throw new CliError(`${rel(root, dir)} goes through a symbolic link or junction below .pixelriver, so nothing is written through it: remove the link, then run the command again`, 1);
}

/** A result.json-shaped object: what `extractResult` looks for. */
const looksLikeResult = (v: unknown): v is Record<string, unknown> => Boolean(isRecord(v) && Number.isInteger(v.round) && v.range && typeof v.range === 'object' && Array.isArray(v.findings) && v.counts && typeof v.counts === 'object');

/** The end index of the JSON object that starts at `start` (braces counted outside strings), or -1. */
function objectEnd(src: string, start: number) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < src.length; i += 1) {
    const ch = src[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}' && (depth -= 1) === 0) return i;
  }
  return -1;
}

/**
 * The review result in the file `pixelriver review log --from` names: a result.json, or a review workflow's output that
 * holds it: a JSON value with the result anywhere inside (the returned value, a host's record of the run or its task
 * output file, where the result sits under `result`), JSON lines (a journal: the last result wins), or text with the
 * result between <<<RESULT_JSON and RESULT_JSON>>> or as a bare JSON object. Null when there is none.
 */
export function extractResult(text: string): Record<string, any> | null {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const parse = (s: string) => {
    try {
      return { value: JSON.parse(s) };
    } catch {
      return null;
    }
  };
  const fromText = (s: string, depth: number): Record<string, unknown> | null => {
    const m = /<<<RESULT_JSON\s*\n([\s\S]*?)\n\s*RESULT_JSON>>>/.exec(s);
    const marked = m && parse(m[1]);
    if (marked && looksLikeResult(marked.value)) return marked.value;
    const whole = /^\s*[{[]/.test(s) && parse(s.trim());
    if (whole) return search(whole.value, depth + 1);
    let found = null;
    for (const at of [...s.matchAll(/\{\s*"round"\s*:/g)].map((x) => x.index)) {
      const end = objectEnd(s, at);
      const v = end > at && parse(s.slice(at, end + 1));
      if (v && looksLikeResult(v.value)) found = v.value;
    }
    return found;
  };
  function search(v: unknown, depth = 0): Record<string, unknown> | null {
    if (depth > 8 || v === null || v === undefined) return null;
    if (looksLikeResult(v)) return v;
    if (typeof v === 'string') return /"findings"/.test(v) ? fromText(v, depth) : null;
    if (typeof v !== 'object') return null;
    const values = Array.isArray(v) ? v : Object.values(v);
    for (let i = values.length - 1; i >= 0; i -= 1) {
      const r = search(values[i], depth + 1);
      if (r) return r;
    }
    return null;
  }
  const whole = parse(src);
  if (whole) return search(whole.value);
  const lines = src.split(/\r?\n/).filter((l) => /^\s*[{[]/.test(l));
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const v = parse(lines[i]);
    const r = v && search(v.value);
    if (r) return r;
  }
  return fromText(src, 0);
}

/** One line for an orchestration record on the page (no line breaks in the reason). */
const ranAsLine = (o: { mode: string; agents: number; fallbackReason?: unknown }) => `Ran as: ${orchestrationText({ ...o, fallbackReason: o.fallbackReason ? String(o.fallbackReason).replace(/\s+/g, ' ').trim().slice(0, 200) : null })}.`;

function sectionLines(round: number, result, { paths, now, closed }: { paths: string[]; now: Date; closed: Map<string, { status: string; cell: string }> }) {
  const c = result.counts;
  const died = (result.lenses ?? []).filter((l) => l.status === 'died').map((l) => LENSES.find((x) => x.id === l.id)?.title ?? l.id);
  const lines = [
    `## Correctness review ${round}`,
    '',
    `Reviewed: \`${short(result.range.from)}..${short(result.range.to)}\` (${isEmptyTree(result.range.from) ? "from git's empty tree, before the first commit; " : ''}${paths.join(', ')}), logged ${localDate(now)} from \`.pixelriver/review/r${round}/result.json\`: ${countOf(c.findings, 'finding')}: ${c.kept} kept, ${c.refuted} refuted, ${c.unverified} unverified.`,
  ];
  if (result.orchestration) lines.push(ranAsLine(result.orchestration));
  for (const t of died) lines.push(`Not covered: the "${t}" lens gave no answer (\`pixelriver review packet --round ${round} --recheck\` runs it again).`);
  for (const n of (result.notes ?? []).filter((x) => !/returned nothing/.test(x)).slice(0, 5)) lines.push(`Note: ${cellText(n, 300).replace(/\\\|/g, '|')}`);
  lines.push('');
  if (!result.findings.length) {
    // "No findings." only when every lens answered: a dead lens found nothing because it never looked
    const answered = LENSES.length - new Set(died).size;
    lines.push(!died.length ? 'No findings.' : answered > 0 ? 'No findings from the lenses that answered; the range is not covered until the dead lens runs.' : 'No findings: no lens answered, so this range is not reviewed.');
    return lines;
  }
  lines.push('| ID | Severity | Title | Status | Regression scenario |', '|---|---|---|---|---|');
  for (const f of result.findings) {
    const done = closed.get(f.id.toLowerCase());
    const where = `\`${cellText(f.file, 200).replace(/`/g, '')}${f.line ? `:${f.line}` : ''}\``;
    const status = done ? done.status : f.status;
    const last = done ? done.cell : f.status === 'refuted' ? 'n/a' : '—';
    lines.push(`| ${f.id} | ${f.severity} | ${cellText(f.title, 200)} (${where}) | ${status} | ${last} |`);
  }
  return lines;
}

/** Rows a re-log keeps as they are: fixed with a scenario, fixed (unscriptable) or not a defect (cells as written). */
function closedRows(rows: ReviewRow[] | null | undefined, ids: Set<string>) {
  const out = new Map();
  for (const r of rows ?? []) {
    if (!ids.has(r.id.toLowerCase()) || !CLOSED_STATUSES.includes(r.status)) continue;
    const cell = (r.cells?.[4] ?? '').trim();
    if (!cell || /^(?:—|–|-|n\/a)$/i.test(cell)) continue;
    out.set(r.id.toLowerCase(), { status: r.status, cell });
  }
  return out;
}

/**
 * Check a round's result.json and write `## Correctness review <n>` on tech/verification.md (the range, how it ran,
 * then one row per finding). Rows already closed (fixed, fixed (unscriptable), not a defect) stay closed. With `from`,
 * the result is read from that file (a result.json, or the workflow's output that holds it) and written into the
 * round's folder first. `orchestration` ({ mode, agents, fallbackReason }, from --mode/--agents/--fallback) records how
 * the review ran in result.json. A bad result is reported (`errors`), never written. `check`: only check the shape (a
 * draft, with `from`), write nothing.
 */
export function logReview({ cwd, round: wanted = null, from = null, orchestration = null, check = false, now = new Date() }: { cwd: string; round?: number | null; from?: string | null; orchestration?: { mode: string; agents: number; fallbackReason: string | null } | null; check?: boolean; now?: Date }) {
  if (wanted !== null && (!Number.isInteger(wanted) || wanted < 1 || wanted > MAX_ROUND)) usage(`--round must be an integer from 1 to ${MAX_ROUND}`);
  if (orchestration) {
    const bad = orchestrationErrors(orchestration);
    if (bad.length) usage(bad[0].replace(/^orchestration\./, '--').replace(/^--fallbackReason/, '--fallback'));
  }
  const root = findProjectRoot(cwd);
  const page = verificationPage(root);
  const logged = parseReviewSections(page.body);
  const disk = diskRounds(root).filter((d) => d.result);
  let round = wanted;
  let file: string;
  let result;
  let errors;
  if (from !== null) {
    file = path.resolve(cwd, from);
    if (!existsSync(file)) fail(`--from ${from}: no such file`, 1);
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
    } catch (err) {
      fail(`${rel(root, file)}: cannot read it (${errorCode(err) ?? errorMessage(err)})`, 1);
    }
    result = extractResult(text);
    if (!result) fail(`${rel(root, file)} holds no review result (a JSON object with round, range, findings and counts): pass the round's result.json, or the review workflow's output that returned it`, 1);
    if (round === null) round = result.round >= 1 && result.round <= MAX_ROUND ? result.round : usage(`${rel(root, file)} has no valid "round": pass --round <n>`);
    // round!: it was given, or the line above set it to result.round (at least 1) or stopped
    errors = validateResult(result, { round: round! }).errors.map((e) => `${rel(root, file)}: ${e}`);
  } else {
    if (round === null) {
      const unlogged = disk.filter((d) => !logged.some((s) => s.round === d.round));
      round = (unlogged.at(-1) ?? disk.at(-1))?.round ?? null;
      if (round === null) fail('no result.json under .pixelriver/review/ yet: make a packet (pixelriver review packet), run its workflow, then log it with --from <the workflow\'s output file>', 1);
    }
    file = path.join(roundDir(root, round), 'result.json');
    if (!existsSync(file)) fail(`no ${rel(root, file)}: after a workflow, pass --from <the workflow's output file> (it writes that file); else run the review from pixelriver review packet --round ${round} first`, 1);
    ({ result, errors } = loadResult(file, round, root));
  }
  if (errors.length) return { round, ok: false as const, errors, file: rel(root, file), ...(check ? { checked: true } : {}) };
  // --check: the shape only; nothing is written (a draft checked before or during the run)
  if (check) return { round, ok: true as const, checked: true as const, errors: [], file: rel(root, file), counts: result.counts };
  // round!: here and below: the --from branch set it at line 1279 or stopped, the other branch stopped at line 1286 while it was null
  const own = path.join(roundDir(root, round!), 'result.json');
  if (orchestration) result.orchestration = { mode: orchestration.mode, agents: orchestration.agents, fallbackReason: orchestration.fallbackReason ?? null };
  if (orchestration || path.resolve(file) !== path.resolve(own)) {
    refuseLink(root, path.dirname(own));
    ensureLocalDir(root); // .pixelriver/ stays git-ignored
    mkdirSync(path.dirname(own), { recursive: true });
    writeFileSync(own, `${JSON.stringify(result, null, 2)}\n`);
  }
  let paths = reviewPaths(root, null).paths;
  try {
    const pj = JSON.parse(readFileSync(path.join(roundDir(root, round!), 'packet.json'), 'utf8'));
    if (Array.isArray(pj.paths) && pj.paths.every((x: unknown) => typeof x === 'string')) paths = pj.paths;
  } catch {
    // no packet.json (a hand-made result): the default paths
  }
  const prev = logged.find((s) => s.round === round);
  const ids = new Set<string>(result.findings.map((f) => f.id.toLowerCase()));
  const closed = closedRows(prev?.rows, ids);
  const body = placeReviewSection(page.body, round!, sectionLines(round!, result, { paths, now, closed }));
  const written = body !== page.body;
  if (written) writeWikiPage(page, body);
  const pick = (status: string) => result.findings.filter((f) => f.status === status && !closed.has(f.id.toLowerCase()));
  const lensesDied = diedIn(result) ?? [];
  const open = new Set(result.findings.filter((f) => f.status !== 'refuted' && !closed.has(f.id.toLowerCase())).map((f) => f.id));
  return {
    round, ok: true as const, page: VERIFICATION_PAGE, written, file: rel(root, own), range: result.range, counts: result.counts,
    kept: pick('kept'), unverified: pick('unverified'), closed: [...closed.keys()], lensesDied, covered: !lensesDied.length,
    orchestration: result.orchestration ?? null,
    similar: similarPairs(result.findings).filter(([a, b]) => open.has(a) && open.has(b)),
  };
}

const findingLine = (f) => `  ${f.id} ${f.severity} ${f.file}${f.line ? `:${f.line}` : ''}: ${f.title}`;

/** Text for `pixelriver review log`. */
export function formatLog(r: ReturnType<typeof logReview>) {
  if (r.checked && r.ok) return `${r.file} has the result shape (round ${r.round}: ${countOf(r.counts.findings, 'finding')} so far); nothing was logged: pixelriver review log --round ${r.round} logs result.json`;
  if (!r.ok) return [`${r.file} does not have the result shape, so nothing was logged:`, ...r.errors.map((e) => `  error: ${e}`), 'fix: write it again from the workflow\'s returned result (brief.md "result.json" has the shape), then log again'].join('\n');
  const c = r.counts;
  const lines = [`correctness review ${r.round} ${r.written ? 'logged in' : 'already logged in'} ${r.page} (${short(r.range.from)}..${short(r.range.to)}): ${countOf(c.findings, 'finding')}, ${c.kept} kept, ${c.refuted} refuted, ${c.unverified} unverified${r.closed.length ? `; ${r.closed.length} already closed` : ''}`];
  lines.push(r.orchestration
    ? `ran as: ${orchestrationText(r.orchestration)}`
    : `how this review ran is not recorded: pixelriver review log --round ${r.round} --mode workflow|subagents|single --agents <n> --fallback "<why not a workflow>"`);
  if (r.kept.length) lines.push('kept (fix each):', ...r.kept.map(findingLine));
  if (r.unverified.length) lines.push(`unverified (a skeptic gave no answer; treat as kept, or re-run the missing skeptics: pixelriver review packet --round ${r.round} --recheck):`, ...r.unverified.map(findingLine));
  for (const [a, b] of r.similar ?? []) lines.push(`check: ${a} and ${b} are in the same file with similar titles: one bug or two? (nothing was merged; a duplicate needs one fix)`);
  for (const l of r.lensesDied) lines.push(`not covered: the ${l} lens gave no answer: pixelriver review packet --round ${r.round} --recheck`);
  if (r.kept.length || r.unverified.length) {
    lines.push(
      'next: fix each kept finding and add a regression scenario that fails without the fix and passes with it (never delete an assertion to get green), then:',
      `  pixelriver review log --round ${r.round} --fixed <id> --scenario <name>`,
      '  (a regression of another kind: pixelriver review fix <id> --regression unit:<test file>[#<name>] | browser:<script> | boot:<script> | device:<check> | owner:<area>)',
      `  (no scenario step can drive the fix: --fixed <id> --unscriptable "<why>" --evidence <file:line>; measurement disproved it: --fixed <id> --not-a-defect "<measured evidence>")`,
    );
  }
  if (r.lensesDied.length) {
    lines.push(`incomplete: ${short(r.range.from)}..${short(r.range.to)} is not covered until the dead ${r.lensesDied.length === 1 ? 'lens runs' : 'lenses run'}: pixelriver review packet --round ${r.round} --recheck, then log again (until then pixelriver review status lists the gap and the next packet re-covers this range)`);
  } else if (!r.kept.length && !r.unverified.length) {
    lines.push('nothing to fix.');
  }
  return lines.join('\n');
}

// ------------------------------------------------------------------------------------------------- --fixed

/** A scenario file's own name (its "name"), else its file name. */
function scenarioName(file: string) {
  try {
    const name = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))?.name;
    if (typeof name === 'string' && name.trim()) return name.trim();
  } catch {
    // not JSON: the file name
  }
  return path.basename(file).replace(/\.json$/i, '');
}

/** What findScenario found: not a scenario path, a scenario, none (with near names), or nothing. */
type ScenarioFound =
  | { notScenario: true; missing?: undefined; name?: undefined; file?: undefined; near?: undefined }
  | { notScenario?: undefined; missing?: undefined; name: string; file: string; near?: undefined }
  | { notScenario?: undefined; missing: true; name?: undefined; file?: undefined; near: string[] }
  | null;

function findScenario(root: string, cwd: string, raw: string): ScenarioFound {
  const dir = path.join(root, 'pixelriver', 'scenarios');
  if (/[\\/]/.test(raw)) {
    // a path names a scenario file: pixelriver/scenarios/<name>.json (where pixelriver scenario run finds them), nothing else
    const abs = path.resolve(cwd, raw);
    // Windows and macOS disks fold case by default: a differently cased folder is the same one there
    const fold = (p: string) => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p);
    if (fold(path.dirname(abs)) !== fold(path.resolve(dir)) || !/\.json$/i.test(abs)) return { notScenario: true };
    return existsSync(abs) && statSync(abs).isFile() ? { name: scenarioName(abs), file: abs } : null;
  }
  const name = raw.replace(/\.json$/i, '');
  const direct = path.join(dir, `${name}.json`);
  if (existsSync(direct)) return { name, file: direct };
  let list: string[] = [];
  try {
    list = readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.json'));
  } catch {
    list = [];
  }
  for (const f of list) {
    try {
      if (JSON.parse(readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, ''))?.name === name) return { name, file: path.join(dir, f) };
    } catch {
      // an invalid scenario file is no match
    }
  }
  return { missing: true, near: list.map((f) => f.replace(/\.json$/i, '')).filter((n) => name.split(/[-_]/).some((w) => w.length > 2 && n.includes(w))).slice(0, 5) };
}

/**
 * The evidence of an unscriptable fix: `<file>:<line>` (the line must exist) or a file such as a capture, inside the
 * project. Returns `{ file, line }` (project-relative POSIX path, line or null) or fails with what is wrong.
 */
function evidenceRef(root: string, cwd: string, raw: string) {
  const m = /^(.*?):(\d+)$/.exec(raw.trim());
  const name = m && !/^[A-Za-z]$/.test(m[1]) ? m[1] : raw.trim();
  const line = m && !/^[A-Za-z]$/.test(m[1]) ? Number(m[2]) : null;
  const abs = [path.resolve(root, name), path.resolve(cwd, name)].find((f) => existsSync(f)) ?? path.resolve(root, name);
  const relPath = path.relative(root, abs);
  if (!relPath || relPath.startsWith('..') || path.isAbsolute(relPath)) fail(`--evidence ${raw}: not a file in this game project (give <file>:<line> of the fix, e.g. src/scenes/Play.ts:429, or a capture)`, 1);
  if (!existsSync(abs) || !statSync(abs).isFile()) fail(`--evidence ${raw}: no such file in the project (give <file>:<line> of the fix, e.g. src/scenes/Play.ts:429, or a capture)`, 1);
  if (line !== null) {
    const count = readFileSync(abs, 'utf8').replace(/\r?\n$/, '').split(/\r?\n/).length;
    if (line < 1 || line > count) fail(`--evidence ${raw}: ${toPosix(relPath)} has ${countOf(count, 'line')}, so line ${line} does not exist`, 1);
  }
  return { file: toPosix(relPath), line };
}

/**
 * --regression <kind:ref>: `{ kind, value, raw }` (kind in lower case); refused when it is not `<kind>:<ref>`.
 */
function regressionRef(raw: string) {
  const m = /^([A-Za-z][\w-]{0,30}):(\S.*)$/.exec(String(raw ?? '').trim());
  if (!m || m[2].startsWith('//')) usage(`--regression takes <kind>:<ref>: scenario:<name>, unit:<test file>[#<test name>], browser:<script>, boot:<script>, device:<check> or owner:<area> (got "${String(raw).slice(0, 80)}")`);
  const kind = m[1].toLowerCase();
  const value = m[2].trim().replace(/\.+$/, '');
  return { kind, value, raw: `${kind}:${value}` };
}

/** A closing text must say something: at least a short sentence. */
function closingText(flag: string, text: unknown, example: { what: string; text: string }) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (t.length < 12) usage(`--${flag} needs the ${example.what} in words (12+ characters), e.g. --${flag} "${example.text}"`);
  return t;
}

/**
 * Close one finding: fixed with its regression scenario (a name, or the path of a file in pixelriver/scenarios/; it must
 * exist), fixed without one when no scenario step can drive it (`unscriptable`: why, plus `evidence` <file:line> of
 * the fix), or not a defect when measurement disproved it (`notADefect`: the measured evidence). A refuted finding is
 * not marked fixed unless `refutedReal` (play proved it real after both skeptics refuted it; result.json keeps the
 * refutations). Review status and the done audit count every closed row as closed.
 */
export function markFixed({ cwd, round: wanted = null, id, scenario = null, regression = null, unscriptable = null, evidence = null, notADefect = null, refutedReal = false }: { cwd: string; round?: number | null; id: string; scenario?: string | null; regression?: string | null; unscriptable?: string | null; evidence?: string | null; notADefect?: string | null; refutedReal?: boolean }) {
  const ways = [scenario, regression, unscriptable, notADefect].filter((x) => x !== null && x !== undefined).length;
  if (ways !== 1) usage('--fixed <id> takes one of: --regression <kind:ref> (scenario:<name>, unit:<test file>[#<name>], browser:<script>, boot:<script>, device:<check>, owner:<area>), --scenario <name>, --unscriptable "<why>" --evidence <file:line>, --not-a-defect "<measured evidence>"');
  // --regression scenario:<name> is the scenario route; any other kind is checked through the evidence registry
  const typed = regression === null || regression === undefined ? null : regressionRef(regression);
  if (typed?.kind === 'scenario') {
    // scenario:<name>/<shot> names a screenshot of the scenario: the regression is the scenario (a file path is kept whole)
    const ref = splitRef('scenario', typed.value);
    return markFixed({ cwd, round: wanted, id, scenario: ref.sub && !/\.json$/i.test(typed.value) ? ref.name : typed.value, refutedReal });
  }
  if (unscriptable !== null && (evidence === null || evidence === undefined)) usage('--unscriptable needs --evidence <file:line>: the line of the fix (or a capture that shows it)');
  const root = findProjectRoot(cwd);
  const page = verificationPage(root);
  const sections = parseReviewSections(page.body);
  const fromId = /^R(\d+)-/i.exec(id);
  const round = wanted ?? (fromId ? Number(fromId[1]) : sections.find((s) => s.rows.some((r) => r.id.toLowerCase() === id.toLowerCase()))?.round ?? null);
  const sec = sections.find((s) => s.round === round);
  if (!sec) fail(`no "## Correctness review ${round ?? '<n>'}" on ${VERIFICATION_PAGE}: log the review first (pixelriver review log${round ? ` --round ${round}` : ''})`, 1);
  const row = sec.rows.find((r) => r.id.toLowerCase() === id.toLowerCase());
  if (!row) fail(`${id} is not in correctness review ${round} (${sec.rows.map((r) => r.id).join(', ') || 'no findings'})`, 1);
  if (row.status === 'refuted' && notADefect !== null) fail(`${row.id} is refuted already (both skeptics refuted it with evidence): it is closed and needs no --not-a-defect`, 1);
  if (row.status === 'refuted' && !refutedReal) {
    fail(`${row.id} is refuted (both skeptics refuted it with evidence), so it is not marked fixed and the refutation stays on record. If play proved it real after all, fix it with its regression scenario and pass --refuted-real`, 1);
  }
  let status;
  let cell;
  let out;
  if (scenario !== null) {
    const found = findScenario(root, cwd, scenario);
    if (found?.notScenario) fail(`${toPosix(scenario)} is not a scenario: pass a scenario name or the path of pixelriver/scenarios/<name>.json (the regression scenario that fails without the fix)`, 1);
    if (!found || found.missing) {
      const name = path.basename(scenario).replace(/\.json$/i, '');
      fail(`no scenario "${scenario}" in pixelriver/scenarios/ (looked for pixelriver/scenarios/${name}.json${found?.near?.length ? `; near: ${found.near.join(', ')}` : ''}): write the regression scenario first: it must fail without the fix and pass with it`, 1);
    }
    status = 'fixed';
    cell = `\`${cellText(found.name, 80)}\``;
    const newest = scenarioRuns(root).map((run) => ({ stamp: run.stamp, hit: run.results.find((x) => x.name === found.name) })).find((x) => x.hit);
    out = { kind: 'scenario' as const, scenario: found.name, scenarioFile: rel(root, found.file), newestRun: newest ? { stamp: newest.stamp, status: newest.hit!.status } : null };
  } else if (typed) {
    // a regression of another kind (a unit test, a standalone browser or boot script, a device check, an owner verdict):
    // it must resolve as a tick's evidence does; a kind PixelRiver does not check is taken as written, with a note
    const known = kindOf(typed.kind);
    let note = null;
    let file = null;
    if (known) {
      const index = evidenceIndex(root);
      if (known.scratch && !index.hasScratch()) fail(`--regression ${typed.raw}: this checkout has no .pixelriver/ (nothing has run here): run the check first`, 1);
      const r = resolveRef(index, { ...splitRef(typed.kind, typed.value), raw: typed.raw });
      if (!r.ok) fail(`--regression ${typed.raw}: ${r.reason}; the regression must fail without the fix and pass with it`, 1);
      file = r.file ?? null;
      note = r.note ?? null;
    } else {
      note = unknownKinds([typed.raw])[0]?.note ?? `"${typed.kind}:" is no evidence kind PixelRiver checks, so it is taken as written`;
    }
    status = 'fixed';
    cell = `\`${cellText(typed.raw, 160).replace(/`/g, '')}\``;
    out = { kind: 'regression' as const, regression: typed.raw, evidenceKind: typed.kind, file, note };
  } else if (unscriptable !== null) {
    const why = closingText('unscriptable', unscriptable, { what: 'reason no scenario step can drive the fix', text: 'the kit has no step that holds a pointer through a blur' });
    // evidence!: line 1462 stops an --unscriptable without --evidence
    const ev = evidenceRef(root, cwd, evidence!);
    const where = `${ev.file}${ev.line ? `:${ev.line}` : ''}`;
    status = UNSCRIPTABLE;
    cell = `unscriptable: ${cellText(why, 160)} (\`${cellText(where, 120).replace(/`/g, '')}\`)`;
    out = { kind: 'unscriptable' as const, why, evidence: where };
  } else {
    const measured = closingText('not-a-defect', notADefect, { what: 'measured evidence', text: 'measured 58 CSS px rendered at phone-portrait, above the 48 px minimum' });
    status = NOT_A_DEFECT;
    cell = `not a defect: ${cellText(measured, 200)}`;
    out = { kind: 'not-a-defect' as const, evidence: measured };
  }
  const lines = normalizeText(page.body).split('\n');
  const end = headingsOf(lines).find((h) => h.i > sec.line && h.level <= 2)?.i ?? lines.length;
  const at = lines.findIndex((l, i) => i > sec.line && i < end && /^\s*\|/.test(l) && splitCells(l)[0]?.toLowerCase() === row.id.toLowerCase());
  const cells = rawCells(lines[at]);
  while (cells.length < 5) cells.push('');
  cells[3] = status;
  cells[4] = cell;
  lines[at] = `| ${cells.join(' | ')} |`;
  const body = lines.join('\n');
  const already = body === page.body;
  if (!already) writeWikiPage(page, body);
  return { round, id: row.id, title: row.title, status, page: VERIFICATION_PAGE, already, wasRefuted: row.status === 'refuted', ...out };
}

export function formatFixed(r: ReturnType<typeof markFixed>) {
  const head = `${r.id} ${r.already ? 'was already' : 'now'}`;
  if (r.kind === 'unscriptable') {
    return [`${head} ${UNSCRIPTABLE} in correctness review ${r.round}${r.wasRefuted ? ' (refuted by the skeptics, real in play)' : ''}: ${r.why} (evidence ${r.evidence})`, 'pixelriver review status and the done audit count it as closed, and the final note lists it; when a scenario step can drive it later (a pointer or pad hold), give it its regression scenario'].join('\n');
  }
  if (r.kind === 'not-a-defect') {
    return [`${head} ${NOT_A_DEFECT} in correctness review ${r.round}: ${r.evidence}`, 'pixelriver review status and the done audit count it as closed; result.json keeps the skeptics\' verdicts'].join('\n');
  }
  if (r.kind === 'regression') {
    return [
      `${r.id} ${r.already ? 'was already' : 'marked'} fixed in correctness review ${r.round}${r.wasRefuted ? ' (refuted by the skeptics, real in play)' : ''} with regression ${r.regression}${r.file ? ` (${r.file})` : ''}`,
      ...(r.note ? [`note: ${r.note}`] : []),
      'it must fail without the fix and pass with it; never delete an assertion to get it green',
    ].join('\n');
  }
  const run = r.newestRun ? `its newest run: ${r.newestRun.status} (${r.newestRun.stamp})` : `no run of it is recorded yet: pixelriver scenario run ${r.scenario}`;
  return [`${r.id} ${r.already ? 'was already' : 'marked'} fixed in correctness review ${r.round}${r.wasRefuted ? ' (refuted by the skeptics, real in play)' : ''} with scenario ${r.scenario} (${r.scenarioFile}); ${run}`, 'it must fail without the fix and pass with it; never delete an assertion to get it green'].join('\n');
}

// ------------------------------------------------------------------------------------------------- status

/** A result's orchestration record when it is well formed, else null. */
const orchestrationOf = (result: { orchestration?: { mode: string; agents: number; fallbackReason?: string | null } } | null | undefined) => (result?.orchestration && !orchestrationErrors(result.orchestration).length ? { mode: result.orchestration.mode, agents: result.orchestration.agents, fallbackReason: result.orchestration.fallbackReason ?? null } : null);

/**
 * The budget's cap on correctness reviews (`reviews` in pixelriver budget: one under 2 hours) and the rounds started
 * (a packet made counts), or null with no budget (no cap). Once `reached`, the files changed after the last review are a
 * known gap of the done audit, not a reason for another packet.
 */
function reviewCap(project: Record<string, unknown> | null, started: number) {
  const reviews: unknown = capsOf(project).reviews;
  if (typeof reviews !== 'number') return null;
  return { reviews, started, reached: started >= reviews };
}

/**
 * The reviews so far: per round (logged on tech/verification.md, a result not yet logged, or a packet only) the
 * counts, the open findings (kept or unverified, not closed), the findings closed without a scenario (unscriptable or
 * not a defect: the final note lists them), how each round ran, whether game files changed since the last
 * reviewed commit (`git: false` runs no git, so changedSince stays null), and the budget's review cap (reviewCap).
 * Never fails for a missing wiki or git.
 */
export function reviewStatus({ cwd, git: useGit = true, env = process.env }: { cwd: string; git?: boolean; env?: Record<string, string | undefined> }) {
  const root = findProjectRoot(cwd);
  const project = projectOf(root);
  let page = null;
  try {
    page = readWikiPage(wikiRootFor(root, project), VERIFICATION_PAGE);
  } catch {
    page = null;
  }
  const logged = page && !page.error ? parseReviewSections(page.body) : [];
  const disk = diskRounds(root);
  const coverage = coverageRounds(logged, disk);
  const numbers = [...new Set([...logged.map((s) => s.round), ...disk.map((d) => d.round)])].sort((a, b) => a - b);
  const rounds = [];
  const open = [];
  const pending = [];
  const closedWithoutScenario = [];
  for (const n of numbers) {
    const sec = logged.find((s) => s.round === n);
    const d = disk.find((x) => x.round === n);
    const cov = coverage.find((c) => c.round === n);
    const counts = { findings: 0, kept: 0, fixed: 0, unscriptable: 0, notADefect: 0, refuted: 0, unverified: 0, open: 0 };
    let range = null;
    let orchestration = orchestrationOf(readResultLoose(d?.result));
    if (sec) {
      range = sec.from && sec.to ? { from: sec.from, to: sec.to } : null;
      orchestration ??= sec.orchestration;
      for (const r of sec.rows) {
        counts.findings += 1;
        if (r.status === 'fixed' || r.status === UNSCRIPTABLE) counts.fixed += 1;
        if (r.status === UNSCRIPTABLE) counts.unscriptable += 1;
        if (r.status === NOT_A_DEFECT) counts.notADefect += 1;
        if (r.status === UNSCRIPTABLE || r.status === NOT_A_DEFECT) closedWithoutScenario.push({ round: n, id: r.id, severity: r.severity, title: r.title, status: r.status, note: (r.cells?.[4] ?? '').replace(/\\\|/g, '|') });
        else if (r.status === 'refuted') counts.refuted += 1;
        else if (r.status === 'kept' || r.status === 'unverified') {
          counts[r.status] += 1;
          open.push({ round: n, id: r.id, severity: r.severity, title: r.title, status: r.status, logged: true });
        }
      }
    } else if (d?.result) {
      let result = null;
      try {
        result = JSON.parse(readFileSync(d.result, 'utf8').replace(/^\uFEFF/, ''));
      } catch {
        result = null;
      }
      if (!result || validateResult(result, { round: n }).errors.length) {
        pending.push(`r${n}: result.json does not have the result shape: pixelriver review log --round ${n} lists what is wrong`);
      } else {
        range = result.range;
        for (const f of result.findings) {
          counts.findings += 1;
          // validateResult passed: every status is kept, refuted or unverified
          counts[f.status as 'kept' | 'refuted' | 'unverified'] += 1;
          if (f.status !== 'refuted') open.push({ round: n, id: f.id, severity: f.severity, title: `${f.title} (${f.file}${f.line ? `:${f.line}` : ''})`, status: f.status, logged: false });
        }
        pending.push(`r${n}: result.json is not logged yet: pixelriver review log --round ${n}`);
      }
    } else {
      pending.push(`r${n}: packet made, no result yet: run it as .pixelriver/review/r${n}/brief.md "Run it" says (review-workflow.js, the pixelriver:review workflow, or the subagents or single-agent version); a workflow that ran: pixelriver review log --round ${n} --from <its output file>`);
      continue;
    }
    counts.open = counts.kept + counts.unverified;
    // a lens that gave no answer leaves the round's range unreviewed: an open gap, never "clean"
    const lensesDied = cov?.died ?? [];
    if (lensesDied.length) {
      const span = range ? `${short(range.from)}..${short(range.to)}` : 'its range';
      pending.push(`r${n}: not covered: the ${lensesDied.map(lensTitle).join(', ')} ${lensesDied.length === 1 ? 'lens' : 'lenses'} gave no answer, so ${span} is not fully reviewed: pixelriver review packet --round ${n} --recheck, then pixelriver review log --round ${n} (or the next packet re-covers it)`);
    } else if (cov?.relog) {
      pending.push(`r${n}: result.json was rechecked after it was logged: pixelriver review log --round ${n}`);
    }
    rounds.push({ round: n, logged: Boolean(sec), range, counts, lensesDied, covered: !lensesDied.length, orchestration: orchestration ?? null });
  }
  const totals = { rounds: rounds.length, findings: 0, kept: 0, fixed: 0, unscriptable: 0, notADefect: 0, refuted: 0, unverified: 0, open: 0, uncovered: 0 };
  for (const r of rounds) for (const k of ['findings', 'kept', 'fixed', 'unscriptable', 'notADefect', 'refuted', 'unverified', 'open'] as const) totals[k] += r.counts[k];
  totals.uncovered = rounds.filter((r) => !r.covered).length;
  // "reviewed up to": the newest round that covers its whole range
  const last = [...rounds].reverse().find((r) => r.covered && r.range?.to);
  let changedSince = null;
  if (last && useGit) {
    const git = gitIn(root, { env, required: false });
    const since = git?.sha(last.range.to);
    const files = since ? changedSinceCommit(git!, since, reviewPaths(root, null).spec) : null;
    if (files) changedSince = { since: short(since), round: last.round, files };
  }
  return { rounds, totals, open, closedWithoutScenario, pending, lastReviewed: last ? { round: last.round, to: last.range.to } : null, changedSince, cap: reviewCap(project, numbers.length) };
}

/**
 * How each review ran, for the progress line and the final report: `[{ kind: 'review', round, mode, agents,
 * fallbackReason }]` from result.json, else the page's "Ran as:" line; rounds with no record are left out. Never fails.
 */
export function reviewOrchestration({ cwd }: { cwd: string }) {
  try {
    return reviewStatus({ cwd, env: {} }).rounds.filter((r) => r.orchestration).map((r) => ({ kind: 'review', round: r.round, ...r.orchestration }));
  } catch {
    return [];
  }
}

export function formatStatus(s: ReturnType<typeof reviewStatus>) {
  if (!s.rounds.length && !s.pending.length) return 'no correctness review yet: pixelriver review packet makes the first (pixelriver-build references/correctness-review.md)';
  const t = s.totals;
  const lines = [`correctness reviews: ${countOf(t.rounds, 'round')}, ${countOf(t.findings, 'finding')}: ${t.fixed} fixed${t.unscriptable ? ` (${t.unscriptable} unscriptable)` : ''}, ${t.refuted} refuted, ${t.notADefect ? `${t.notADefect} not a defect, ` : ''}${t.open} open (${t.kept} kept, ${t.unverified} unverified)${t.uncovered ? `; ${countOf(t.uncovered, 'round')} not covered (a lens gave no answer)` : ''}`];
  for (const r of s.rounds) {
    const c = r.counts;
    lines.push(`  r${r.round}${r.range ? ` ${short(r.range.from)}..${short(r.range.to)}` : ''}${r.logged ? '' : ' (not logged)'}: ${countOf(c.findings, 'finding')}, ${c.fixed} fixed, ${c.refuted} refuted, ${c.notADefect ? `${c.notADefect} not a defect, ` : ''}${c.open} open${r.covered ? '' : `; not covered (${r.lensesDied.join(', ')} gave no answer)`}; ${r.orchestration ? `ran as ${orchestrationText(r.orchestration)}` : 'how it ran is not recorded'}`);
  }
  for (const p of s.pending) lines.push(`pending: ${p}`);
  if (s.open.length) {
    lines.push('open findings (fix each with a regression scenario, then pixelriver review log --round <n> --fixed <id> --scenario <name>, or another regression: pixelriver review fix <id> --regression <kind:ref>; or close it with --unscriptable "<why>" --evidence <file:line>, or --not-a-defect "<measured evidence>"):');
    for (const f of s.open) lines.push(`  ${f.id} ${f.severity} ${f.title} [${f.status}]`);
  }
  if (s.closedWithoutScenario.length) {
    lines.push('closed without a regression scenario (the final note lists them):');
    for (const f of s.closedWithoutScenario) lines.push(`  ${f.id} ${f.severity} ${f.title}: ${f.note}`);
  }
  // the budget's reviews are spent: the files changed after the last review are a known gap, never another packet
  const capped = s.cap?.reached ? `the budget's review cap is reached (${countOf(s.cap.reviews, 'correctness review')} per build, ${s.cap.started} started)` : null;
  // check 14 passes with the gap named only while no kept or unverified finding is open: an open one blocks it
  const passes = s.open.length ? `check 14 passes with that gap named once the ${countOf(s.open.length, 'open finding')} above ${s.open.length === 1 ? 'is' : 'are'} closed` : 'check 14 passes with that gap named';
  if (s.changedSince) {
    const f = s.changedSince.files;
    const what = capped ? `${capped}: no new packet; name them on the done audit's Known gaps: line, and ${passes}` : 'review them (pixelriver review packet) before the done audit, or list them as a known gap';
    lines.push(f.length
      ? `game files changed since review ${s.changedSince.round} (${s.changedSince.since}), the last that covers its whole range: ${f.length}: ${f.slice(0, 6).join(', ')}${f.length > 6 ? ', …' : ''}; ${what}`
      : `no game file changed since review ${s.changedSince.round} (${s.changedSince.since})`);
  } else if (s.rounds.length && !s.lastReviewed) {
    // the newest round a lens left uncovered: its recheck is no new packet, so the spent cap allows it
    const uncovered = [...s.rounds].reverse().find((r) => !r.covered);
    const capFix = uncovered ? `recheck round ${uncovered.round} (pixelriver review packet --round ${uncovered.round} --recheck, then pixelriver review log --round ${uncovered.round}) before the done audit, or list the game as not reviewed in the known gaps` : 'list the game as not reviewed in the known gaps';
    lines.push(`no review covers its whole range yet (a lens gave no answer, or no range is recorded): ${capped ? `${capped}: ${capFix}` : 'recheck it or make a new packet before the done audit, or list the game as not reviewed in the known gaps'}`);
  }
  return lines.join('\n');
}
