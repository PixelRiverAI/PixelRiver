// What every pixelriver run does before its command (main.mts, and hook-entry.mts for the hooks): keep the stable
// launcher pointing at the newest installed CLI, and find a newer installed CLI to hand the command to. Small on
// purpose: the hooks load it on every tool call.
import { fileURLToPath } from 'node:url';
import { getVersion } from './paths.mts';

/** The CLI's entry, pixelriver.mjs: what the stable launcher `$PIXELRIVER_HOME/bin/pixelriver.mjs` imports. */
export const CLI_FILE = fileURLToPath(new URL('../pixelriver.mjs', import.meta.url));

/** Under tests (`PIXELRIVER_TEST=1`, or `node --test`, which sets NODE_TEST_CONTEXT for its processes and their children). */
export const underTest = (e: Record<string, string | undefined> | undefined) => e?.PIXELRIVER_TEST === '1' || Boolean(e?.NODE_TEST_CONTEXT);

/** The launcher module and the PixelRiver home resolver, loaded only when a command needs them. */
const launcherModules = () => Promise.all([import('./services/launcher.mts'), import('./services/home.mts')]);

/**
 * Keep the stable launcher pointing at the newest installed CLI. Best effort and silent: it never
 * fails or slows a command noticeably, and it is skipped under tests whether the marker is in the env passed to main() or
 * in this process's own, so a test run never touches the real ~/.pixelriver.
 */
export async function refreshLauncher(env: Record<string, string | undefined>) {
  if (underTest(env) || underTest(process.env)) return;
  try {
    const [{ ensureLauncher }, { pixelriverHome }] = await launcherModules();
    ensureLauncher(pixelriverHome(env), CLI_FILE, getVersion(), { env });
  } catch {
    // an unwritable or odd home never fails a command
  }
}

/**
 * The newer installed CLI to hand this command to (launcher.mts handoffTarget), or null; never under tests, and never
 * an error (a run that cannot tell runs here).
 */
export async function newerCli(env: Record<string, string | undefined>) {
  if (underTest(env) || underTest(process.env)) return null;
  try {
    const [{ handoffTarget }, { pixelriverHome }] = await launcherModules();
    return handoffTarget(pixelriverHome(env), CLI_FILE, getVersion(), { env: { ...process.env, ...env } });
  } catch {
    return null;
  }
}
