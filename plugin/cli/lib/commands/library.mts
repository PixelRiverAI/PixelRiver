// `pixelriver library [<path>] [--kind image|mesh|audio|data|file] [--no-receipt] [--json]`: everything this game has
// had made, one line per asset (its path, kind and state, then how often it was made, when last, by which command and
// in which run, the source whose receipt it has, or why it has none), a count line with the size of the kept copies,
// at most MAX_PROBLEMS problem lines and a `next:` line (../recipes/library.mts has the data). `<path>` narrows it to
// one project path or the folder below it. The whole text stays inside AGENT_OUTPUT_BUDGET: the asset lines get the
// room the other lines leave, and past it one line says how many more there are and which filters narrow them; --json
// lists every asset and every problem.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { sizeText } from '../browser-install.mts';
import { AGENT_OUTPUT_BUDGET, CliError, count, escapeLine, usage } from '../output.mts';
import { findProjectRoot, PROJECT_FILE } from '../project.mts';
import { FACT_KINDS } from '../recipes/facts.mts';
import { libraryData } from '../recipes/library.mts';
import { workWords } from '../recipes/outside-work.mts';
import type { LibraryAsset, LibraryData, LibraryOutside, LibraryProblem, LibraryReceipt } from '../recipes/library.mts';
import type { CommandContext } from './index.mts';

const USAGE = 'usage: pixelriver library [<path>] [--kind image|mesh|audio|data|file] [--no-receipt] [--json]';
/** Most problem lines the text shows, and the longest one. */
const MAX_PROBLEMS = 5;
const MAX_PROBLEM_LINE = 200;

/** The refusal outside a PixelRiver project, shared by library and receipt. */
export function notAProject(): CliError {
  return new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
}

/** The project root for a command that reads a game's receipts, or the `not-a-project` refusal. */
export function gameRoot(cwd: string): string {
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) throw notAProject();
  return root;
}

/** A step type in a person's words: the command it is (`sprite.clean` is `sprite clean`). */
export const commandWords = (type: string | null) => (type ? type.replace(/\./g, ' ') : 'an unknown command');

/** What is wrong with a receipt's run, in words, or ''. */
export function receiptTrouble(r: LibraryReceipt): string {
  const damage = r.problems.filter((p) => p !== 'unsealed');
  if (damage.length) return `its receipt's log is damaged (${damage.join(', ')})`;
  return r.problems.includes('unsealed') ? 'its receipt was never finished (the command stopped while writing it)' : '';
}

/** "made N times, last <date> by <command> (<provider>), run <id>" for a list of receipts, newest first. */
/**
 * Who made a file, in words `pixelriver library` and `pixelriver audit receipts` both say: a provider by its id; the
 * agent's code-drawn art (an agent capability) as drawn by your agent; agent work with no capability as made by your
 * agent, never more.
 */
export function makerWords(provider: string, capability: string | null): string {
  if (provider !== 'agent') return provider;
  return capability ? 'drawn by your agent' : 'made by your agent';
}

function madeText(receipts: LibraryReceipt[]): string {
  const last = receipts[0];
  const trouble = receiptTrouble(last);
  // a recipe run's result is said by its recipe (and what it makes), with the provider that made the picture
  const by = last.recipe ? `recipe ${last.recipe}${last.subject ? ` ("${escapeLine(last.subject)}")` : ''}${last.result ? `, its result ${escapeLine(last.result)}${last.part ? ` (part ${escapeLine(last.part)})` : ''}` : ''}` : commandWords(last.type);
  if (last.work) return `made ${count(receipts.length, 'time')}, last ${last.at.slice(0, 10)} outside a run: ${escapeLine(workWords(last.work))}, receipt ${last.id}${trouble ? `; ${trouble}` : ''}`;
  return `made ${count(receipts.length, 'time')}, last ${last.at.slice(0, 10)} by ${by}${last.provider ? ` (${makerWords(last.provider, last.capability)})` : ''}, run ${last.id}${trouble ? `; ${trouble}` : ''}`;
}

/** What an asset's own problems add to its line. */
const ASSET_WORDS: Readonly<Record<string, string>> = Object.freeze({
  'link-damaged': 'its record names a receipt in a form that cannot be read',
  'receipt-output-missing': 'its record names a receipt whose run does not hold this file',
  'not-read': 'not read (see the problems)',
});

/**
 * Why an asset with no receipt here has none, in words: recorded with provenance add, derived from a file with no receipt here,
 * recorded without one (its record pins the file's hash: its receipt could not be written, or it was recorded by hand),
 * or made before receipts (its record pins no hash).
 */
export function noReceiptWords(a: LibraryAsset): string {
  const derived = a.record?.derivedFrom;
  if (derived) return `no receipt here: derived from ${derived.asset}, which has none here`;
  if (a.record?.byHand) return 'no receipt (recorded with provenance add)';
  return a.record?.hash ? 'recorded without a receipt' : 'no receipt (made before receipts)';
}

/** One asset's line. */
function assetLine(a: LibraryAsset, own: LibraryProblem[]): string {
  let how: string;
  const source = a.madeFrom.find((m) => m.via === 'derived');
  if (a.made) {
    const vs = a.matches === 'changed' && a.state !== 'missing' ? '; changed since' : '';
    how = `${madeText(a.receipts)}${vs}`;
  } else if (a.matches === 'receipt not on this machine') how = `receipt not on this machine (run ${a.missingRun})${a.recordMatches === false ? '; changed since its record' : ''}`;
  else if (a.matches === 'receipt of its source' && source) how = `the receipt of its source: derived from ${source.path ?? a.record?.derivedFrom?.asset ?? 'a file outside the project'}, run ${source.run}`;
  else how = noReceiptWords(a);
  const extra = [...new Set(own.map((p) => ASSET_WORDS[p.code]).filter(Boolean))];
  const moved = a.movedFrom.length ? `; moved from ${a.movedFrom.join(', ')}` : '';
  const retired = a.retiredTo ? ` to ${a.retiredTo}` : '';
  const aside = a.setAsideAfter ? `; set aside by the person after approval (run ${a.setAsideAfter.run}${a.setAsideAfter.why ? `: ${escapeLine(a.setAsideAfter.why)}` : ''})` : '';
  return `${a.path} · ${a.kind} · ${a.state}${retired} · ${how}${moved}${aside}${extra.length ? `; ${extra.join('; ')}` : ''}`;
}

const outsideLine = (o: LibraryOutside) => `outside the project: ${o.file} · ${o.kind} · ${madeText(o.receipts)}`;

/** Where a problem is, once, at the start of its line. */
const problemWhere = (p: LibraryProblem) => (p.asset ? `${p.asset}: ` : p.run ? `run ${p.run}: ` : p.file ? `${p.file}: ` : '');

/** One short problem line. */
function problemLine(p: LibraryProblem): string {
  const line = `problem: ${problemWhere(p)}${p.code}: ${p.message}`;
  return line.length > MAX_PROBLEM_LINE ? `${line.slice(0, MAX_PROBLEM_LINE - 1)}…` : line;
}

/** The command's text: one line per asset and outside file while they fit, then the counts, problems and next step. */
export function libraryText(data: LibraryData): string {
  const { assets, outside, problems, total, filters, store } = data;
  const tail: string[] = [];
  const shownProblems = problems.slice(0, MAX_PROBLEMS).map(problemLine);
  const problemTail = [...shownProblems, ...(problems.length > MAX_PROBLEMS ? [`… and ${problems.length - MAX_PROBLEMS} more problems: pixelriver library --json lists every one`] : [])];
  if (!total.assets && !total.outside) {
    const unreadable = problems.some((p) => p.code === 'runs-unreadable');
    return [unreadable ? 'no receipt could be read (see the problem) and no provenance record names an asset' : 'nothing made yet: no receipt in .pixelriver/recipes/runs/ and no provenance record', ...problemTail].join('\n');
  }
  const n = (test: (a: LibraryAsset) => boolean) => assets.filter(test).length;
  const parts = ([
    [n((a) => a.made > 0), 'with a receipt'],
    [n((a) => a.matches === 'receipt of its source'), 'with the receipt of its source'],
    [n((a) => a.matches === 'no receipt'), 'with no receipt'],
    [n((a) => a.matches === 'receipt not on this machine'), 'whose receipt is not on this machine'],
  ] as const).filter(([k]) => k).map(([k, what]) => `${k} ${what}`);
  const after = ([
    [n((a) => a.matches === 'changed' && a.state !== 'missing'), 'changed since its receipt'],
    [n((a) => a.recordMatches === false), 'changed since its record'],
    [n((a) => a.matches === 'not read'), 'not read'],
    [n((a) => a.state === 'missing'), 'missing'],
    [n((a) => a.state === 'retired'), 'retired'],
  ] as const).filter(([k]) => k).map(([k, what]) => `${k} ${what}`);
  const filtered = filters.kind !== null || filters.noReceipt || filters.path !== null;
  const of = filtered ? ` (of ${total.assets}; ${[filters.path ?? '', filters.kind ? `--kind ${filters.kind}` : '', filters.noReceipt ? '--no-receipt' : ''].filter(Boolean).join(' ')})` : '';
  // the store grows with every run: its kept copies and their size, and that nothing clears them yet
  const kept = store.runs ? `${count(store.files, 'kept copy', 'kept copies')} (${sizeText(store.bytes)}) in ${count(store.runs, 'receipt')}, which nothing clears yet` : '';
  const counts = [after.join(', '), outside.length ? `${count(outside.length, 'file')} made outside the project` : '', kept].filter(Boolean);
  tail.push(`${count(assets.length, 'asset')}${of}${parts.length ? `: ${parts.join(', ')}` : ''}${counts.length ? `; ${counts.join('; ')}` : ''}`);
  tail.push(...problemTail);
  if (assets.some((a) => a.made) || outside.length) tail.push(`next: pixelriver receipt show <asset path or run id> shows how one was made${problems.some((p) => p.run) ? '; pixelriver receipt verify checks every receipt' : ''}`);
  // the asset lines get what the other lines leave, with room for the line that says how many more there are
  const narrow = [filters.path === null ? 'a folder (pixelriver library <folder>)' : '', filters.kind === null ? `--kind ${FACT_KINDS.join('|')}` : '', filters.noReceipt ? '' : '--no-receipt'].filter(Boolean).join(' or ');
  const moreLine = (more: number) => `… and ${more} more not shown (the text stops near ${AGENT_OUTPUT_BUDGET} characters)${narrow ? `: narrow it with ${narrow}` : ''}; --json lists every one`;
  const room = AGENT_OUTPUT_BUDGET - tail.reduce((s, l) => s + l.length + 1, 0) - moreLine(1e9).length - 1;
  const byAsset = new Map<string, LibraryProblem[]>();
  for (const p of problems) if (p.asset) byAsset.set(p.asset, [...(byAsset.get(p.asset) ?? []), p]);
  const rows = [...assets.map((a) => assetLine(a, byAsset.get(a.path) ?? [])), ...outside.map(outsideLine)];
  const lines: string[] = [];
  let size = 0;
  for (const row of rows) {
    if (size + row.length + 1 > room) break;
    lines.push(row);
    size += row.length + 1;
  }
  if (rows.length > lines.length) lines.push(moreLine(rows.length - lines.length));
  return [...lines, ...tail].join('\n');
}

/** The folder or path a person typed, as a project path (forward slashes, no `./`, no trailing slash), or null for all. */
function folderOf(root: string, typed: string): string | null {
  const rel = path.isAbsolute(typed) ? path.relative(root, typed) : typed;
  const clean = path.posix.normalize(rel.split(path.sep).join('/').replace(/\\/g, '/')).replace(/\/+$/, '');
  if (clean === '.' || clean === '') return null;
  if (path.isAbsolute(clean) || clean === '..' || clean.startsWith('../')) usage(`${typed} is outside the project: name a path inside it, from the project root. ${USAGE}`);
  return clean;
}

export async function run({ argv, flags, cwd }: CommandContext) {
  if (argv.length > 1) usage(USAGE);
  const kindFlag = flags.kind;
  if (kindFlag !== undefined && (typeof kindFlag !== 'string' || !FACT_KINDS.some((k) => k === kindFlag))) usage(`--kind takes ${FACT_KINDS.join(', ')}. ${USAGE}`);
  const kind = FACT_KINDS.find((k) => k === kindFlag) ?? null;
  const root = gameRoot(cwd);
  const data = libraryData(root, { kind, noReceipt: flags['no-receipt'] === true, path: argv.length ? folderOf(root, argv[0]) : null });
  return { data, text: libraryText(data) };
}
