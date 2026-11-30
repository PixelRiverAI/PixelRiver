// FL Studio's command-line render: FL64.exe /R /E<formats> /O<out folder> <project.flp> (or /F<folder>: every .flp in
// it) opens FL, renders the playlist and closes it. PixelRiver starts the program itself (shell:false), so no shell
// rewrites the switches (Git Bash turns /R into R:/). A render is proven by its files, written after the start.
import { statSync } from 'node:fs';
import path from 'node:path';
import { FlpError } from './flp.mts';
import { runProcess } from './proc.mts';

/** The formats FL's /E switch takes that PixelRiver asks for. */
export const RENDER_FORMATS = Object.freeze(['wav', 'mp3', 'ogg', 'flac'] as const);
export type RenderFormat = (typeof RENDER_FORMATS)[number];
/** How long a render may take before FL is stopped (ms): a long orchestral song renders in under a minute. */
export const DEFAULT_RENDER_TIMEOUT_MS = 10 * 60 * 1000;

/** Starts FL with `args` and waits for it to exit (tests stand in for it). */
export type FlRunner = (o: { program: string; args: string[]; cwd: string; timeoutMs: number }) => Promise<{ code: number | null; timedOut: boolean; error: string | null; durationMs: number }>;

export const defaultFlRunner: FlRunner = async ({ program, args, cwd, timeoutMs }) => {
  const r = await runProcess({ cmd: program, args, cwd, timeoutMs });
  return { code: r.code, timedOut: r.timedOut, error: r.error, durationMs: r.durationMs };
};

/** FL's switches for a render of one project or of every project in a folder. */
export function renderArgs({ project, folder, out, formats }: { project?: string; folder?: string; out: string; formats: readonly RenderFormat[] }): string[] {
  const args = ['/R', `/E${formats.join(',')}`];
  if (folder !== undefined) args.push(`/F${folder}`);
  args.push(`/O${out}`);
  if (project !== undefined) args.push(project);
  return args;
}

const mtimeOf = (file: string): number | null => {
  try {
    const st = statSync(file);
    return st.isFile() && st.size > 0 ? st.mtimeMs : null;
  } catch {
    return null;
  }
};

/**
 * Render projects with FL and return the files it wrote: for each project base name and format, `<out>/<base>.<format>`.
 * A file missing, older than the start or not rewritten since before the run is an error (`fl-render-missing`), as are
 * a timeout (`fl-render-timeout`) and a program that could not start (`fl-render-failed`).
 */
export async function flRender({ program, project, folder, bases, out, formats, timeoutMs = DEFAULT_RENDER_TIMEOUT_MS, runner = defaultFlRunner, now = Date.now }: {
  program: string; project?: string; folder?: string; bases: string[]; out: string; formats: readonly RenderFormat[];
  timeoutMs?: number; runner?: FlRunner; now?: () => number;
}): Promise<{ files: Array<{ base: string; format: RenderFormat; file: string }>; durationMs: number; args: string[] }> {
  // file times can trail the clock by a little on some file systems; a file already there must change
  const started = now() - 2000;
  const expected = bases.flatMap((base) => formats.map((format) => ({ base, format, file: path.join(out, `${base}.${format}`) })));
  const before = new Map(expected.map((x) => [x.file, mtimeOf(x.file)]));
  const args = renderArgs({ project, folder, out, formats });
  const r = await runner({ program, args, cwd: out, timeoutMs });
  if (r.error !== null) throw new FlpError(`FL Studio did not start (${program}): ${r.error}`, 'fl-render-failed');
  if (r.timedOut) throw new FlpError(`FL Studio did not finish the render in ${Math.round(timeoutMs / 1000)} s and was stopped`, 'fl-render-timeout');
  const files: Array<{ base: string; format: RenderFormat; file: string }> = [];
  const missing: string[] = [];
  for (const { base, format, file } of expected) {
    const at = mtimeOf(file);
    const was = before.get(file) ?? null;
    if (at === null || at < started || (was !== null && at <= was)) missing.push(`${base}.${format}`);
    else files.push({ base, format, file });
  }
  if (missing.length) {
    throw new FlpError(`FL Studio exited (code ${r.code ?? 'none'}, ${Math.round(r.durationMs / 1000)} s) without writing ${missing.slice(0, 6).join(', ')}${missing.length > 6 ? ` and ${missing.length - 6} more` : ''} in ${out}`, 'fl-render-missing');
  }
  return { files, durationMs: r.durationMs, args };
}
