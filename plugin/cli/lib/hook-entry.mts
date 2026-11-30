// The hooks' own entry: pixelriver.mjs loads it in place of main.mts for a direct `pixelriver hook <Event>` run (what
// hosts run on every tool call). It does what main() does for that one command (the launcher refresh, the handoff to a
// newer installed CLI, the arguments, the hook command) without loading the command table, the help index and the
// YAML printer, about half the code main() loads: on a machine busy with gates and browsers the hook must start well
// inside the host's timeout, or the host runs the tool without its guards.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './args.mts';
import { newerCli, refreshLauncher } from './cli-start.mts';
import { getVersion } from './paths.mts';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Run `pixelriver hook …` (argv after `node pixelriver.mjs`, starting with "hook") as main() would.
 * @returns the exit code
 */
export async function hookMain(argv: string[]): Promise<number> {
  const env = process.env;
  // a host that closed the pipe: the hook ends quietly, as it does on any error
  for (const stream of [process.stdout, process.stderr]) stream.on('error', () => process.exit(0));
  await refreshLauncher(env);
  // a session keeps the PixelRiver it loaded; a newer installed one takes the command, as in main()
  const newer = await newerCli(env);
  if (newer) {
    let mod: unknown = null;
    try {
      mod = await import(pathToFileURL(newer.cliPath).href);
    } catch {
      // the newer copy would not load: this one runs the command
    }
    const main = isRecord(mod) ? mod.main : undefined;
    if (typeof main === 'function') {
      process.env.PIXELRIVER_HANDED_OFF = getVersion();
      const code: unknown = await Reflect.apply(main, undefined, [argv]);
      return typeof code === 'number' ? code : 0;
    }
  }
  const { _, flags } = parseArgs(argv);
  const cwd = path.resolve(process.cwd(), typeof flags.cwd === 'string' ? flags.cwd : '.');
  const { run } = await import('./commands/hook.mts');
  const result = await run({ argv: _.slice(1), rawArgv: argv, flags, cwd, json: false, stdout: process.stdout, stderr: process.stderr });
  if (!result.silent && typeof result.text === 'string') process.stdout.write(result.text.endsWith('\n') ? result.text : `${result.text}\n`);
  return result.exitCode ?? 0;
}
