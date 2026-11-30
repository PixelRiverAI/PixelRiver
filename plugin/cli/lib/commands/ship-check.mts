// `pixelriver ship-check [--dist dist] [--src folders,files] [--finishing]`: the mechanical ship checks (../shipcheck.mts);
// exit 1 on any error. --finishing is the final ship gate of Finishing (as pixelriver/project.json stage finishing or done
// is): a build that shows no PixelRiver credit (credit-missing) is an error there, a warning before.
// Without --src the source is index.html's scripts and what they import, plus src/ (the whole project without an entry).
// The text ends with the notes, the `weight:` line, the `credit:` line and every active ship.* waiver; --json holds them
// as `notes`, `weight`, `credit`, `waivers`, and every words-* finding as `words`.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { CliError, usage } from '../output.mts';
import { PROJECT_FILE, findProjectRoot, readProject } from '../project.mts';
import { renderShipCheck, shipCheck } from '../shipcheck.mts';
import type { CommandContext } from './index.mts';

/** @param ctx */
export async function run({ argv, flags, cwd }: CommandContext) {
  for (const [k, v] of Object.entries(flags)) {
    if (['json', 'cwd', 'help'].includes(k)) continue;
    if (k === 'finishing') {
      if (v !== true) usage('--finishing takes no value');
      continue;
    }
    if (!['dist', 'src'].includes(k)) usage('pixelriver ship-check takes --dist <folder>, --src <folders,files>, --finishing and --json');
    if (typeof v !== 'string' || !v.trim()) usage(`--${k} needs a value`);
  }
  if (argv.length) usage('pixelriver ship-check takes no arguments (run it in the game project)');
  const root = findProjectRoot(cwd);
  // an unreadable project.json stops the check: its ship.* waivers and stack would otherwise drop without a word
  let project = null;
  if (existsSync(path.join(root, PROJECT_FILE))) {
    try {
      project = readProject(root);
    } catch (err) {
      throw new CliError((err as Error).message, 1); // readProject throws only Error (it is not proven by a check here)
    }
  }
  const r = shipCheck({
    projectRoot: root,
    ...(typeof flags.dist === 'string' ? { dist: flags.dist } : {}),
    ...(typeof flags.src === 'string' ? { src: flags.src.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
    project,
    finishing: flags.finishing === true,
  });
  return { data: r, text: renderShipCheck(r), exitCode: r.ok ? 0 : 1 };
}
