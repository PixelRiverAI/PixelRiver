// `pixelriver feedback export [--out <dir>]`: write an opt-in bundle of how this session went (requests and verdicts,
// milestones, gate runs and durations, spend, learnings and tried fixes) as feedback.json and feedback.md, after the
// leak scan, with this project's folder and the home folder, the user's and the machine's names and e-mail addresses
// replaced (feedback.mts). It prints the files for the owner to read before sharing anything, and never sends anything
// anywhere.
import path from 'node:path';
import { CliError, count, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { projectRootOf } from '../services/extend.mts';
import type { CommandContext } from './index.mts';

const VALUE_FLAGS = Object.freeze(['out']);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> }) {
  const [sub, ...rest] = ctx.argv;
  if (sub !== 'export') usage(`Unknown or missing feedback subcommand "${String(sub ?? '').slice(0, 40)}" (expected: export)`);
  if (rest.length) usage('pixelriver feedback export takes no arguments (pass the folder with --out <dir>)');
  for (const [name, value] of Object.entries(ctx.flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (!VALUE_FLAGS.includes(name)) usage('pixelriver feedback export takes --out <dir> and --json');
    if (typeof value !== 'string' || !value) usage(`--${name} needs a value`);
  }
  const root = projectRootOf(ctx.cwd);
  if (!root) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json), so there is no session to export', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project' } });
  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  const [{ exportFeedback }, { gatherSecrets }] = await Promise.all([import('../feedback.mts'), import('../services/scan.mts')]);
  // the exact key values this machine can read, for the leak scan (never printed)
  const { secrets, unreadable } = deps.secrets ? { secrets: deps.secrets, unreadable: [] } : await gatherSecrets({ projectRoot: root, env, ...(deps.backends ? { backends: deps.backends } : {}), ...(deps.cards ? { cards: deps.cards } : {}) });
  const r = await exportFeedback(root, { out: ctx.flags.out as string | undefined, cwd: ctx.cwd, now: deps.now ?? new Date(), secrets, unreadable, ...(deps.scrub ? { scrub: deps.scrub } : {}), ...(deps.readers ? { readers: deps.readers } : {}) });
  const shown = (f: string) => {
    const rel = toPosix(path.relative(ctx.cwd, f));
    return rel && !rel.startsWith('..') ? rel : f;
  };
  const b = r.bundle;
  const counts = `${count(b.requests.length, 'request')}, ${count(b.verdicts.length, 'verdict')}, ${count(b.milestones.length, 'milestone')}, ${count(b.gates.length, 'gate run')}, ${count(Object.keys(b.spend?.byProvider ?? {}).length, 'provider')} in the spend summary, ${count(b.learnings.length, 'learning')}, ${count(b.tried.length, 'open problem')} with tried fixes`;
  const lines = [
    'wrote the feedback bundle (nothing was sent anywhere):',
    ...r.files.map((f) => `  ${shown(f)}`),
    `it holds ${counts}${b.missing.length ? `; not recorded here: ${b.missing.join('; ')}` : ''}${b.unreadable.length ? `; could not be read: ${b.unreadable.join('; ')}` : ''}`,
    `leak scan: no stored key value and nothing shaped like a key in it${r.scan.complete ? '' : ` (INCOMPLETE: ${r.scan.unreadable.length ? `credentials not readable: ${r.scan.unreadable.join(', ')}` : 'something could not be searched'})`}; this project's folder and your home folder, your user and machine names and e-mail addresses are replaced (other folder names are kept as written)`,
    'Read both files before you share them: they hold your requests and verdicts word for word.',
  ];
  return { data: { dir: r.dir, files: r.files, counts: { requests: b.requests.length, verdicts: b.verdicts.length, milestones: b.milestones.length, gates: b.gates.length, learnings: b.learnings.length, tried: b.tried.length }, missing: b.missing, unreadable: b.unreadable, scan: r.scan }, text: lines.join('\n') };
}
