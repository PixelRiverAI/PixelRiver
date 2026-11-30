// `pixelriver kit add [--engine phaser|three|canvas|auto] [--dir src/playtest] [--force]`
import { formatKitAdd, kitAdd } from '../kit.mts';
import { usage } from '../output.mts';
import type { CommandContext } from './index.mts';

/** @param ctx */
export async function run({ argv, flags, cwd }: CommandContext) {
  const [sub, ...extra] = argv;
  if (sub !== 'add') usage(`pixelriver kit needs a subcommand: add${sub ? ` (got "${sub}")` : ''}`);
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')}`);
  for (const k of ['engine', 'dir']) if (flags[k] === true) usage(`--${k} needs a value`);
  const result = kitAdd(cwd, {
    engine: typeof flags.engine === 'string' ? flags.engine : 'auto',
    dir: typeof flags.dir === 'string' ? flags.dir : undefined,
    force: flags.force === true,
  });
  return { data: result, text: formatKitAdd(result) };
}
