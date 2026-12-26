// Can this command write in PixelRiver's own folder ($PIXELRIVER_HOME)? Codex's sandbox keeps that folder closed to shell
// commands, and it should stay closed: it holds the user's approvals and the launcher that runs outside the sandbox, so
// a command that could write there could approve for the user or have its own code run unsandboxed. What needs the
// folder says so at once, with what to do, instead of a lock that looks busy.
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errorCode, field } from '../guards.mts';
import { CliError } from '../output.mts';
import { inCodex } from './sandbox.mts';

/** What a folder that refuses new files answers. */
const CLOSED_CODES: ReadonlySet<unknown> = new Set(['EPERM', 'EACCES', 'EROFS']);
/** The gateway tools that do outside the sandbox what `pixelriver home` cannot do inside it. */
export type StudioTool = 'studio_open' | 'studio_reply';

/** Make the folder when it is missing, and a file in it that goes at once. */
function writeProbe(home: string) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = path.join(home, `.open-${randomBytes(6).toString('hex')}`);
  writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
  try {
    rmSync(file, { force: true, maxRetries: 3, retryDelay: 20 });
  } catch {
    // the folder took the file: it is open, and an empty leftover harms nothing
  }
}

/** Whether PixelRiver's folder refuses new files from this process. Any other trouble is left to the write that meets it. */
export function homeClosed(home: string, probe: (home: string) => void = writeProbe): boolean {
  try {
    probe(home);
    return false;
  } catch (err) {
    return CLOSED_CODES.has(errorCode(err));
  }
}

/**
 * Throw `home-closed` when PixelRiver's folder refuses new files. `tool`: the gateway tool that does the same thing
 * under Codex (studio_open opens the browser itself on Windows only: mcp-server.mts says why).
 */
export function assertHomeOpen(home: string, { env = process.env, platform = process.platform, tool, probe }: { env?: Record<string, string | undefined>; platform?: string; tool?: StudioTool; probe?: (home: string) => void } = {}): void {
  if (!homeClosed(home, probe)) return;
  const codex = inCodex(env);
  const viaTool = codex && tool && (tool !== 'studio_open' || platform === 'win32');
  const keep = 'Never add that folder to writable_roots: it holds the user\'s approvals and the launcher that runs outside the sandbox';
  const fix = viaTool
    ? `call the PixelRiver gateway tool ${tool}, which runs outside the sandbox. ${keep}`
    : codex
      ? `run the same command again outside the sandbox, with the user's approval when Codex asks. ${keep}`
      : `check that you can write in ${home}, or set PIXELRIVER_HOME to a folder you can write in`;
  throw new CliError(`this command cannot write in PixelRiver's own folder (${home})${codex ? ": Codex's sandbox keeps it closed" : ''}`, 1, { error: { code: 'home-closed', fix } });
}

/** The fix of a `home-closed` error, or null for any other error. */
export function homeClosedFix(err: unknown): string | null {
  const error = field(field(err, 'details'), 'error');
  const fix = field(error, 'fix');
  return field(error, 'code') === 'home-closed' && typeof fix === 'string' ? fix : null;
}
