// `pixelriver audit ready`: the done-audit blockers PixelRiver already knows (../audit-ready.mts), before an auditor is
// spent on them. Exit 1 while there is one.
import { usage } from '../output.mts';
import { findProjectRoot } from '../project.mts';
import { auditReadiness, formatAuditReadiness } from '../audit-ready.mts';
import type { CommandContext } from './index.mts';

export async function run({ argv, flags, cwd }: CommandContext) {
  const [sub, ...extra] = argv;
  if (sub !== 'ready') usage(`pixelriver audit needs a subcommand: ready${sub ? ` (got "${String(sub).slice(0, 40)}")` : ''}`);
  if (extra.length) usage(`pixelriver audit ready takes no arguments (got "${String(extra[0]).slice(0, 40)}"): run it in the game project, or name it with --cwd`);
  for (const k of Object.keys(flags)) if (!['json', 'cwd', 'help'].includes(k)) usage(`pixelriver audit ready takes only --json and --cwd (got --${k.slice(0, 40)})`);
  const r = auditReadiness(findProjectRoot(cwd));
  return { data: r, text: formatAuditReadiness(r), exitCode: r.ready ? 0 : 1 };
}
