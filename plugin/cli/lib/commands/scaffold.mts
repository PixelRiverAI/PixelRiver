// `pixelriver scaffold <phaser|three|canvas|babylon> [--title T] [--port N] [--orientation landscape|portrait|any]
//   [--pixel-art [--short N]] [--force]`, or `pixelriver scaffold --orientation <o> [--pixel-art [--short N]]` (no stack: set
//   the view of the game here, before or after its scaffold, without copying the template)
import { formatScaffold, formatView, GAME_STACKS, ORIENTATIONS, scaffold, setView } from '../scaffold.mts';
import { usage } from '../output.mts';
import type { CommandContext } from './index.mts';

/** @param ctx */
export async function run({ argv, flags, cwd }: CommandContext) {
  const [stack, ...extra] = argv;
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')} (quote a multi-word --title)`);
  for (const name of ['title', 'port', 'orientation', 'short']) if (flags[name] === true) usage(`--${name} needs a value`);
  let port;
  if (flags.port !== undefined && flags.port !== false) {
    if (!/^\d+$/.test(String(flags.port))) usage(`--port must be an integer (got "${flags.port}")`);
    port = Number(flags.port);
  }
  let pixelShort;
  if (flags.short !== undefined && flags.short !== false) {
    if (!/^\d+$/.test(String(flags.short))) usage(`--short must be an integer, the art's short side in pixels (180 or 360; got "${flags.short}")`);
    pixelShort = Number(flags.short);
  }
  if (flags['pixel-art'] !== undefined && typeof flags['pixel-art'] !== 'boolean') usage('--pixel-art takes no value (the short side is --short N)');
  const orientation = typeof flags.orientation === 'string' ? flags.orientation.trim().toLowerCase() : undefined;
  if (orientation !== undefined && !ORIENTATIONS.includes(orientation)) usage(`--orientation must be one of ${ORIENTATIONS.join(', ')} (got "${flags.orientation}")`);
  const pixelArt = flags['pixel-art'] === true;
  if (!stack) {
    if (orientation === undefined && !pixelArt && pixelShort === undefined) {
      usage(`pixelriver scaffold needs a stack: ${GAME_STACKS.join(' | ')} (or --orientation <o>, --pixel-art [--short N] alone to set the view of the game here)`);
    }
    const given = ['title', 'port', 'force'].filter((name) => flags[name] !== undefined && flags[name] !== false);
    if (given.length) usage(`${given.map((n) => `--${n}`).join(', ')} need${given.length === 1 ? 's' : ''} a stack: pixelriver scaffold <${GAME_STACKS.join('|')}> …`);
    const result = setView(cwd, { orientation, pixelArt, pixelShort });
    return { data: result, text: formatView(result) };
  }
  const title = typeof flags.title === 'string' ? flags.title : undefined;
  const result = scaffold(cwd, {
    stack: String(stack).toLowerCase(),
    title,
    port,
    force: flags.force === true,
    orientation,
    pixelArt,
    pixelShort,
  });
  return { data: result, text: formatScaffold(result) };
}
