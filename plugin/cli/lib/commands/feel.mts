// `pixelriver feel check [<scenario>…] [--run] [--json]`: the feel contract (pixelriver/wiki/design/feel.md ## Contract) checked
// over the newest event log of each scenario (.pixelriver/feel/events/, kept by pixelriver scenario run); --run runs those
// scenarios first. PASS / MISS / UNMEASURED / NOTE per row; exit 0 only when every measurable row passes.
// `pixelriver feel init [--preset <genre>]`: write pixelriver/wiki/design/feel.md from the template, with a genre's start rows.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkFeel, FEEL_PAGE, FEEL_PRESETS, feelCounts, feelMet, feelPageText, findPreset, rowText } from '../feel.mts';
import { CliError, usage } from '../output.mts';
import { findProjectRoot, PROJECT_FILE, readProject } from '../project.mts';
import { generatedBy, toPosix } from '../paths.mts';
import { isoDateTime, localDate } from '../dates.mts';
import { fillTemplate, loadTemplates } from '../templates.mts';
import { appendLog, buildIndexes, wikiRootFor } from '../wiki.mts';
import type { CommandContext } from './index.mts';

const USAGE = 'usage: pixelriver feel check [<scenario>…] [--run] [--json]';
const FLAGS = ['json', 'cwd', 'help', 'run'];

function requireProject(cwd: string) {
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) {
    throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  }
  return root;
}

const MARK: Record<string, string | undefined> = { pass: 'PASS', miss: 'MISS', unmeasured: 'UNMEASURED' };

/** What formatFeelCheck prints: checkFeel's result with the verdict (`ok`). */
export type FeelCheckText = {
  ok: boolean; page?: string | null; file?: string | null; missing?: string[]; stale?: Array<{ name: string; why: unknown }>;
  logs: Array<{ name: string; at?: unknown; old?: boolean }>;
  rows: Array<{ kind: string; metric: string; note?: unknown; pass: boolean | null; samples?: number }>;
};

/** The deps a test passes in place of the plugin's templates. */
type FeelDeps = { loadTemplates?: typeof loadTemplates };

/** The check as text: a header naming the logs, one line per row, then the counts and what to do. */
export function formatFeelCheck(r: FeelCheckText) {
  const lines = [`feel contract (${r.page ?? `pixelriver/wiki/${FEEL_PAGE}`}) over ${r.logs.length} scenario log${r.logs.length === 1 ? '' : 's'}: ${r.logs.map((l) => `${l.name} (${String(l.at ?? '').slice(0, 16).replace('T', ' ')})`).join(', ')}`];
  for (const row of r.rows) {
    const mark = MARK[row.kind] ?? 'NOTE';
    if (mark === 'NOTE') {
      lines.push(`  NOTE        ${row.metric}: ${row.note}`);
      continue;
    }
    const samples = row.pass !== null ? `, ${row.samples} sample${row.samples === 1 ? '' : 's'}` : '';
    lines.push(`  ${mark.padEnd(10)}  ${rowText(row)}${samples}${row.note ? `: ${row.note}` : ''}`);
  }
  for (const n of r.missing ?? []) lines.push(`note: no stored event log for ${n}`);
  for (const s of r.stale ?? []) lines.push(`note: ignored the stored event log of ${s.name} (${s.why}); the next pixelriver scenario run removes it`);
  const old = (r.logs ?? []).filter((l) => l.old).map((l) => l.name);
  if (old.length) lines.push(`note: ${old.join(', ')} ${old.length === 1 ? 'was' : 'were'} logged before the game's source last changed: rerun pixelriver scenario run ${old.join(' ')} for current numbers`);
  const c = feelCounts(r.rows);
  const tail = [`${c.passed} pass`, `${c.missed} miss`, `${c.unmeasured} unmeasured`, ...(c.badUnits ? [`${c.badUnits} target unit${c.badUnits === 1 ? '' : 's'} to fix`] : []), ...(c.notes ? [`${c.notes} note${c.notes === 1 ? '' : 's'}`] : [])].join(', ');
  const todo = [
    c.missed ? 'tune the game toward each missed row (or agree a new target with the owner and record why on the page)' : null,
    c.unmeasured ? 'add or extend a scenario (a bot that plays that part) so each unmeasured row gets events, or rerun the ones whose events were lost' : null,
    c.badUnits ? "fix the target's unit in each row whose note says it does not fit (a time in ms or s, a share in %, a count or rate with none)" : null,
    !c.passed && !c.missed && !c.unmeasured && !c.badUnits ? 'write rows the seed metrics can measure' : null,
  ].filter(Boolean);
  lines.push(r.ok ? `${tail}: the contract is met` : `${tail}: NOT met: ${todo.join('; ')}`);
  if (r.file) lines.push(`written: ${r.file}`);
  return lines.join('\n');
}

async function runCheck({ argv, flags, cwd }: CommandContext) {
  for (const k of Object.keys(flags)) if (!FLAGS.includes(k)) usage(`pixelriver feel check takes scenario names, --run and --json. ${USAGE}`);
  const root = requireProject(cwd);
  const names = argv.flatMap((a) => a.split(',')).map((n) => n.trim()).filter(Boolean);
  const notes = [];
  if (flags.run === true) {
    const { runScenarioSuite, formatScenarioRun } = await import('../scenarios.mts');
    // the event logs are SwiftShader's: no GPU check (a feel run is never the gate)
    const report = await runScenarioSuite({ cwd, names, gpuCheck: false });
    // a big run prints its counts line first and last: only the last one is kept
    const kept = formatScenarioRun(report, cwd).split('\n').filter((l) => /^\d+ passed|^report:/.test(l));
    const lastCounts = kept.findLastIndex((l) => /^\d+ passed/.test(l));
    notes.push(...kept.filter((l, i) => i === lastCounts || !/^\d+ passed/.test(l)));
  }
  const r = checkFeel(root, { names });
  const fail = (message: string, fix: string): never => {
    throw new CliError(message, 1, { error: { code: 'feel-unchecked', fix }, ...r });
  };
  if (r.missing.length) {
    const all = checkFeel(root, { write: false }).logs.map((l) => l.name);
    fail(`no stored event log for ${r.missing.join(', ')} (stored: ${all.join(', ') || 'none'}): run pixelriver scenario run ${r.missing.join(' ')} first (or pixelriver feel check --run)`, 'pixelriver scenario run');
  }
  if (!r.contract) fail(`no feel contract yet: pixelriver feel init [--preset <genre>] writes pixelriver/wiki/${FEEL_PAGE}; fill its ## Contract rows from the genre preset and the owner's words`, 'pixelriver feel init');
  if (!r.logs.length) fail('no scenario event logs yet: run pixelriver scenario run (each run keeps every scenario\'s events in .pixelriver/feel/events/), then pixelriver feel check', 'pixelriver scenario run');
  const c = feelCounts(r.rows);
  const ok = feelMet(c);
  const data = { ok, ...r, ...c };
  const text = [...notes, formatFeelCheck(data)].join('\n');
  return { data, text, exitCode: ok ? 0 : 1 };
}

const INIT_USAGE = 'usage: pixelriver feel init [--preset <genre>]';
const presetList = () => Object.entries(FEEL_PRESETS).map(([id, p]) => `${id} (${p.label})`).join(', ');

/** `pixelriver feel init [--preset <genre>]`: write design/feel.md from the template, with the preset's start rows. */
async function runInit({ argv, flags, cwd, deps }: CommandContext & { deps?: FeelDeps }) {
  for (const [k, v] of Object.entries(flags)) {
    if (['json', 'cwd', 'help'].includes(k)) continue;
    if (k !== 'preset') usage(`pixelriver feel init takes --preset and --json. ${INIT_USAGE}`);
    if (typeof v !== 'string') usage(`--preset needs a genre: ${presetList()}`);
  }
  if (argv.length) usage(INIT_USAGE);
  const root = requireProject(cwd);
  const preset = typeof flags.preset === 'string' ? findPreset(flags.preset) : null;
  if (typeof flags.preset === 'string' && !preset) {
    usage(`no feel preset "${flags.preset}". Presets: ${presetList()}. For another genre start from the closest one, or from none (pixelriver feel init) and write the rows with the owner`);
  }
  let project = null;
  try {
    project = readProject(root);
  } catch {
    project = null;
  }
  const wikiRoot = wikiRootFor(root, project);
  const file = path.join(wikiRoot, ...FEEL_PAGE.split('/'));
  const rel = toPosix(path.relative(root, file));
  if (existsSync(file)) throw new CliError(`${rel} already exists: edit its ## Contract rows (pixelriver feel check measures them)`, 1, { error: { code: 'feel-page-exists', fix: `edit ${rel}` } });
  const now = new Date();
  const vars = { title: project?.title ?? 'Untitled Game', date: localDate(now), datetime: isoDateTime(now), generated_by: generatedBy(), mode: project?.mode ?? 'new' };
  const templates = (deps?.loadTemplates ?? loadTemplates)();
  const template = templates.read(FEEL_PAGE);
  if (typeof template !== 'string') {
    const why = templates.warnings?.length ? ` (${templates.warnings.join('; ')})` : '';
    throw new CliError(`the plugin's ${FEEL_PAGE} template is missing${why}: the PixelRiver install is incomplete`, 1, { error: { code: 'template-missing', fix: 'reinstall or update the PixelRiver plugin, then run pixelriver feel init again' } });
  }
  const text = feelPageText(template, { preset, fill: (t) => fillTemplate(t, vars) });
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  const notes = [];
  try {
    buildIndexes(wikiRoot);
    appendLog(wikiRoot, `Created ${FEEL_PAGE}, the feel contract${preset ? ` (from the ${preset.id} preset)` : ''}.`, { kind: 'Update', date: now });
  } catch (err) {
    // the indexes and the log are bookkeeping: the page is written, and the note says what was not
    notes.push(`note: the wiki indexes or log were not updated (${(err instanceof Error ? err.message : String(err)).split('\n')[0]}): pixelriver wiki index rebuilds the indexes`);
  }
  const rows = preset ? preset.rows.length : 0;
  return {
    data: { path: rel, preset: preset?.id ?? null, rows, ...(notes.length ? { notes } : {}) },
    text: [`created ${rel}${preset ? ` with ${rows} ${preset.id} preset rows (genre start values: agree each with the owner)` : ' (empty contract)'}; link it from design/core-loop.md, fill its TODO(pixelriver) markers, then pixelriver scenario run and pixelriver feel check`, ...notes].join('\n'),
  };
}

export async function run(ctx: CommandContext & { deps?: FeelDeps }) {
  const [sub, ...rest] = ctx.argv;
  if (sub === 'check') return runCheck({ ...ctx, argv: rest });
  if (sub === 'init') return runInit({ ...ctx, argv: rest });
  usage(`Unknown or missing feel subcommand "${String(sub ?? '').slice(0, 40)}" (expected: check, init). ${USAGE}`);
}
