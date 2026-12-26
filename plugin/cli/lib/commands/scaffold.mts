// `pixelriver scaffold <phaser|three|canvas|babylon> [--title T] [--port N] [--orientation landscape|portrait|any]
//   [--pixel-art [--short N]] [--force]`, or `pixelriver scaffold --orientation <o> [--pixel-art [--short N]]` (no stack: set
//   the view of the game here, before or after its scaffold, without copying the template)
import { formatScaffold, formatView, GAME_STACKS, ORIENTATIONS, scaffold, setView } from '../scaffold.mts';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { beforeBuild, scaffoldHold } from '../game-start.mts';
import { startRound } from '../interview.mts';
import { CliError, usage } from '../output.mts';
import { PROJECT_FILE, findProjectRoot, readProject } from '../project.mts';
import type { CommandContext } from './index.mts';

/** @param ctx */
export async function run({ argv, flags, cwd, env = process.env }: CommandContext & { env?: Record<string, string | undefined> }) {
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
  // the stack scaffold is the build's first step: in a new game it waits for the build's start (game-start.mts), which
  // pixelriver project set stage=building holds to the owner's go-ahead. A game with the starter already in place
  // (scaffolded before pixelriver init, or by an older CLI) is past that step (beforeBuild). A project.json that does
  // not read is the scaffold's own refusal, below
  const root = findProjectRoot(cwd);
  if (GAME_STACKS.includes(String(stack).toLowerCase()) && existsSync(path.join(root, PROJECT_FILE))) {
    let project: ReturnType<typeof readProject> | null = null;
    try {
      project = readProject(root);
    } catch {
      project = null;
    }
    if (project && beforeBuild(root, project)) {
      const { message, fix } = scaffoldHold(root, project, { env, round: startRound(root, { env }) });
      throw new CliError(message, 1, { error: { code: 'build-not-started', fix } });
    }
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
