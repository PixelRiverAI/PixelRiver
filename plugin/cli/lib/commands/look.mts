// `pixelriver look [<setup|scene|steps.json>...] [--beside <picture>]`: the game as it is now on one contact sheet, from a
// browser that stays warm on the graphics card between calls (../look.mts, ../warm-host.mts). Never gate evidence.
import path from 'node:path';
import { isRecord } from '../guards.mts';
import { count, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { clearLeftBrowsers } from '../browser-close.mts';
import { besidePicture, LOOK_FRAMES } from '../look.mts';
import type { LookReport } from '../look.mts';
import { findProjectRoot } from '../project.mts';
import { askWarmHost, WAIT_S } from '../warm-host.mts';
import { intFlag, sizeFlag, targetFlags } from './playtest.mts';
import type { CommandContext, CommandResult } from './index.mts';

/** `pixelriver look` flags that never take a value (kept in step with LOOK_BOOLEANS in ./index.mts). */
export const LOOK_BOOLEANS = Object.freeze(['end', 'preview', 'reuse-build']);

const isLook = (v: unknown): v is LookReport & { closesAt: string; served: string[] } => isRecord(v) && typeof v.sheet === 'string' && Array.isArray(v.shown) && Array.isArray(v.missing) && Array.isArray(v.notes);

/** The sheet first, then what is not on it, and what this is not. */
export function lookText(r: LookReport): string {
  return [
    `look: ${r.sheet} (${r.shown.map((s) => s.name).join(', ')}${r.beside ? `, beside ${path.posix.basename(r.beside)}` : ''}; drawn on ${r.renderer}, ${(r.ms / 1000).toFixed(1)} s)`,
    ...r.missing.map((m) => `not shown: ${m.name}: ${m.why}`),
    ...r.notes.map((n) => `note: ${n}`),
    `${count(r.shown.length, 'picture')} beside the sheet in ${path.posix.dirname(r.sheet)}/. A look, never gate evidence: prove the change with a scenario or pixelriver playtest script. The browser stays warm; pixelriver look --end closes it.`,
  ].join('\n');
}

export async function run({ argv, flags, cwd, stderr }: CommandContext): Promise<CommandResult> {
  const root = findProjectRoot(cwd);
  const waitMs = (intFlag(flags, 'wait', 5, 3600) ?? WAIT_S) * 1000;
  const say = (line: string) => stderr.write(`${line}\n`);
  if (flags.end === true) {
    if (argv.length) usage('pixelriver look --end closes the warm browser and takes no names');
    const got = await askWarmHost(root, { op: 'stop' }, { waitMs, say });
    // a warm browser whose host was killed, or a run's: a page stuck in its own code goes on without them
    const left = clearLeftBrowsers(root);
    return { data: { closed: got !== null, left }, text: `${got === null ? 'no warm browser was open' : 'the warm browser is closed'}${left ? `; ended ${count(left, 'browser process', 'browser processes')} a killed run left behind` : ''}` };
  }
  const t = targetFlags(flags);
  if (t.prod) usage('--prod serves the build without the playtest kit, and a look needs the kit: use --preview for a frozen build, or pixelriver playtest . for the production one');
  // a step file is named from the folder the command runs in
  const names = argv.flatMap((a) => a.split(',')).map((n) => n.trim()).filter(Boolean).map((n) => (/\.json$/i.test(n) ? toPosix(path.relative(root, path.resolve(cwd, n))) : n));
  const beside = flags.beside === undefined ? null : typeof flags.beside === 'string' && flags.beside ? besidePicture(root, cwd, flags.beside) : usage('--beside needs a picture: a PNG file or a locked state');
  const got = await askWarmHost(root, {
    op: 'look',
    names,
    frames: intFlag(flags, 'frames', 1, 3600) ?? LOOK_FRAMES,
    size: sizeFlag(flags) ?? null,
    beside,
    target: { url: t.url ?? null, dir: t.dir === undefined ? null : path.resolve(cwd, t.dir), cmd: t.cmd ?? null, port: t.port ?? null, preview: t.preview, reuseBuild: t.reuseBuild },
  }, { waitMs, say });
  if (!isLook(got)) throw new Error('the warm browser answered with no look');
  // which server it was, only when it may be the wrong one
  for (const n of got.served) if (n.startsWith('warning:')) say(n);
  return { data: got, text: lookText(got), exitCode: got.missing.length ? 1 : 0 };
}
