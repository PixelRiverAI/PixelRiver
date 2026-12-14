// `pixelriver audit ready`: the done-audit blockers PixelRiver already knows (../audit-ready.mts), before an auditor is
// spent on them. Exit 1 while there is one.
// `pixelriver audit receipts`: every shipped file with a record or a receipt, one line each, and how it was made
// (../recipes/shipped.mts has the data), then the asset files nothing records ("no record"), each with the `pixelriver
// made` line that records it: read-only, exit 0. The text stays inside AGENT_OUTPUT_BUDGET; --json has every row in full.
import { AGENT_OUTPUT_BUDGET, count, escapeLine, usage } from '../output.mts';
import { findProjectRoot } from '../project.mts';
import { auditReadiness, formatAuditReadiness } from '../audit-ready.mts';
import { madeLine, moveLine, shippedFiles } from '../recipes/shipped.mts';
import type { ShippedData, ShippedLicense, ShippedRow, ShippedStep } from '../recipes/shipped.mts';
import type { CommandContext } from './index.mts';
import { commandWords, gameRoot, makerWords } from './library.mts';

/** Most problem lines the text shows. */
const MAX_PROBLEMS = 5;

/** A licence in a word or two. */
const licenseWords = (l: ShippedLicense | 'not known' | null) => (l === null ? '' : l === 'not known' ? 'licence not known' : l.commercial === true ? 'cleared' : l.commercial === false ? 'not cleared for commercial use' : 'conditional');

/** The steps that called a provider (or were the agent's own work), each `provider capability (licence)`. */
function stepsWords(steps: ShippedStep[]): string {
  const called = steps.filter((s) => s.provider !== null);
  // in the words pixelriver library says: agent work with no capability is never said as code-drawn
  return [...new Set(called.map((s) => `${makerWords(String(s.provider), s.capability)}${s.capability ? ` ${s.capability}` : ''} (${licenseWords(s.license)})`))].join(', ');
}

/** One file's line: its path and kind, how it matches, the run and recipe, who approved, the providers and licences. */
function rowLine(r: ShippedRow): string {
  const recipe = r.recipe ? `recipe ${r.recipe.id} r${r.recipe.revision}${r.recipe.preset ? `/${r.recipe.preset}` : ''}${r.recipe.aspect ? `, aspect ${r.recipe.aspect}` : ''}${r.recipe.skipped?.length ? `, step ${r.recipe.skipped.join(', ')} skipped by ${r.recipe.skippedBy === 'person' ? 'the owner' : 'the agent on its own'}, never run` : ''}` : '';
  const result = r.shipped ? `its result ${escapeLine(r.shipped.result)}${r.shipped.part ? ` (part ${escapeLine(r.shipped.part)})` : ''}` : '';
  let how: string;
  switch (r.match) {
    case 'result': how = `the result run ${r.run} shipped`; break;
    case 'derived': how = `derived from ${result} of run ${r.run} (${r.shipped?.path}) by ${r.chain.map((l) => `${commandWords(l.type)} (run ${l.run})`).join(', then ')}`; break;
    case 'changed': how = r.shipped ? `changed since run ${r.run} shipped ${result} at ${r.shipped.path}${r.record?.replaced ? ', recorded by hand in its place' : ''}, with no recorded step between` : `changed since its record was written (the record pins another file), and its receipt (run ${r.run}) is neither here nor committed`; break;
    case 'receipt damaged': how = `the receipt of run ${r.run} does not verify (pixelriver receipt verify ${r.run}): it vouches for nothing`; break;
    case 'run open': how = `run ${r.run} is not sealed`; break;
    case 'record owed': how = `run ${r.run} is sealed and owes its record (pixelriver recipe advance ${r.run})`; break;
    case 'by hand': how = r.run ? `by hand: ${commandWords(r.steps[0]?.type ?? null)}, run ${r.run}${r.editedSinceReceipt ? ', edited since that receipt' : ''}` : `by hand (${r.record?.byHand ? 'provenance add' : 'provenance derive'})`; break;
    case 'no receipt': how = 'no receipt (made before receipts)'; break;
    case 'not on this machine': how = `its receipt (run ${r.run}) is neither here nor committed`; break;
  }
  const a = r.approval;
  const s = r.setAsideAfter;
  const aside = s ? `, then set aside by the person after its approval (${s.at}${s.why ? `: "${escapeLine(s.why)}"` : ''}): the approval no longer stands` : '';
  const who = a ? `approved by ${a.by === 'person' ? 'the person' : a.by === 'stand-in' ? 'a stand-in' : 'the agent'}${a.rule ? ` under "${escapeLine(a.rule)}"` : ''}${a.by === 'stand-in' ? ', not judged by the owner' : ''}${a.approves === 'an earlier link' ? ' (an earlier link, not this file)' : ''}${aside}` : '';
  const made = stepsWords(r.steps) || (r.record?.provider ? `recorded as ${r.record.provider}${r.record.capability ? ` ${r.record.capability}` : ''} (${licenseWords(r.record.license)})` : '');
  const parts = [`${r.path} · ${r.kind} · ${r.generated ? 'generated' : 'not generated'} · ${how}`, recipe, who, made, r.licenseScan ? '' : 'outside the folders services licenses scans'];
  return parts.filter(Boolean).join(' · ');
}

/** Most files of the "no record" section the text names, each with its own `pixelriver made` line. */
const MAX_UNRECORDED = 12;

/**
 * The "no record" section: the asset files no run, receipt or record names, each with the line that records it (a
 * recorded file moved by hand, the line that carries its record to it).
 */
function unrecordedLines(files: readonly string[], moved: ShippedData['moved']): string[] {
  if (!files.length) return [];
  const line = (f: string) => {
    const m = moved.find((x) => x.to === f);
    return m ? `moved by hand from ${escapeLine(m.from)}, whose record pins these bytes: ${moveLine(m.from, f)}` : madeLine(f);
  };
  const shown = files.slice(0, MAX_UNRECORDED).map((f) => `  ${escapeLine(f)}: ${line(f)}`);
  return [
    `no record (${files.length}): asset files in the game that no run, receipt or provenance record names; record how each was made (or make it again through a recipe: pixelriver recipe run custom …):`,
    ...shown,
    ...(files.length > MAX_UNRECORDED ? [`  … and ${files.length - MAX_UNRECORDED} more: --json lists every one (unrecorded)`] : []),
  ];
}

/** The command's text: one line per file while they fit, then the counts, the files with no record and the problems. */
export function receiptsText(data: ShippedData): string {
  const { rows, counts, problems } = data;
  const problemLines = [...problems.slice(0, MAX_PROBLEMS).map((p) => `problem: ${p.asset ? `${p.asset}: ` : p.run ? `run ${p.run}: ` : p.file ? `${p.file}: ` : ''}${p.code}: ${escapeLine(p.message).slice(0, 160)}`), ...(problems.length > MAX_PROBLEMS ? [`… and ${problems.length - MAX_PROBLEMS} more problems: --json lists every one`] : [])];
  const noRecord = unrecordedLines(data.unrecorded, data.moved);
  if (!rows.length) return ['no shipped file has a provenance record or a receipt yet', ...noRecord, ...problemLines].join('\n');
  const m = counts.match;
  const tally = ([
    [m.result + m.derived, `matched (${m.result} the result, ${m.derived} derived by recorded steps)`],
    [m.changed, 'changed since shipped'], [m['receipt damaged'], 'whose receipt does not verify'], [m['run open'], 'of a run not sealed'], [m['record owed'], 'whose record is owed'],
    [m['by hand'], 'by hand'], [m['no receipt'], 'with no receipt'], [m['not on this machine'], 'whose receipt is not here'],
  ] as const).filter(([n]) => n).map(([n, what]) => `${n} ${what}`);
  const aside = rows.filter((r) => r.setAsideAfter !== null).length;
  const tail = [`${count(counts.files, 'shipped file')}, ${counts.generated} generated: ${tally.join(', ')}${counts.standIn ? `; ${counts.standIn} approved by a stand-in, not judged by the owner` : ''}${aside ? `; ${aside} set aside by the person after its approval` : ''}`, ...noRecord, ...problemLines];
  const more = (n: number) => `… and ${n} more not shown (the text stops near ${AGENT_OUTPUT_BUDGET} characters); --json lists every one`;
  const room = AGENT_OUTPUT_BUDGET - tail.reduce((s, l) => s + l.length + 1, 0) - more(1e9).length - 1;
  const lines: string[] = [];
  let size = 0;
  for (const r of rows) {
    const line = rowLine(r);
    if (size + line.length + 1 > room) break;
    lines.push(line);
    size += line.length + 1;
  }
  if (rows.length > lines.length) lines.push(more(rows.length - lines.length));
  return [...lines, ...tail].join('\n');
}

export async function run({ argv, flags, cwd, env }: CommandContext & { env?: Record<string, string | undefined> }) {
  const [sub, ...extra] = argv;
  if (sub !== 'ready' && sub !== 'receipts') usage(`pixelriver audit needs a subcommand: ready or receipts${sub ? ` (got "${String(sub).slice(0, 40)}")` : ''}`);
  if (extra.length) usage(`pixelriver audit ${sub} takes no arguments (got "${String(extra[0]).slice(0, 40)}"): run it in the game project, or name it with --cwd`);
  for (const k of Object.keys(flags)) if (!['json', 'cwd', 'help'].includes(k)) usage(`pixelriver audit ${sub} takes only --json and --cwd (got --${k.slice(0, 40)})`);
  if (sub === 'receipts') {
    const data = shippedFiles(gameRoot(cwd), { env: env ?? process.env });
    return { data, text: receiptsText(data) };
  }
  const r = auditReadiness(findProjectRoot(cwd), { env: env ?? process.env });
  return { data: r, text: formatAuditReadiness(r), exitCode: r.ready ? 0 : 1 };
}
