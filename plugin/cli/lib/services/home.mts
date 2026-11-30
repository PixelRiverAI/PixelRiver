// Where PixelRiver Services keeps its files: the per-user home and the per-project scratch/state.
import os from 'node:os';
import path from 'node:path';

/**
 * The per-user PixelRiver home. `PIXELRIVER_HOME` (trimmed, resolved) wins; otherwise `~/.pixelriver`.
 */
export function pixelriverHome(env: Record<string, string | undefined> = process.env): string {
  const override = typeof env.PIXELRIVER_HOME === 'string' ? env.PIXELRIVER_HOME.trim() : '';
  return override ? path.resolve(override) : path.join(os.homedir(), '.pixelriver');
}

/**
 * Locations inside a PixelRiver home.
 * `appPathsFile`: where `pixelriver services app-path` records apps that detection misses (per user, never in a project).
 * `projectsFile`: what this machine knows of each game folder that no repository can bring (machine-record.mts: the
 * user's confirmations of hands-off, paid and workflow consent, and which projects `pixelriver init` made here).
 */
export function homePaths(home: string): { home: string; providersDir: string; credentialsFile: string; approvalsFile: string; staleFile: string; holdsFile: string; appPathsFile: string; projectsFile: string; binDir: string; launcher: string; pendingDir: string } {
  const binDir = path.join(home, 'bin');
  return {
    home,
    providersDir: path.join(home, 'providers'),
    credentialsFile: path.join(home, 'keys.json'),
    approvalsFile: path.join(home, 'approvals.json'),
    staleFile: path.join(home, 'stale.json'),
    holdsFile: path.join(home, 'credit-holds.json'),
    appPathsFile: path.join(home, 'app-paths.json'),
    projectsFile: path.join(home, 'projects.json'),
    binDir,
    launcher: path.join(binDir, 'pixelriver.mjs'),
    pendingDir: path.join(home, 'pending'),
  };
}

/**
 * Locations inside a game project. `scratch` (`.pixelriver/`) is git-ignored working state; `pixelriver/providers/` and
 * `pixelriver/provenance/` (`provenanceDir`, one sidecar per generated asset) are committed with the project.
 * `scratchAssetsMetaDir` (`.pixelriver/assets-meta/`: the provenance record of every asset that itself sits under
 * `.pixelriver/`, such as a bake-off candidate) and `imagesMetaDir` (`.pixelriver/images-meta/`: one sidecar per image
 * generation) are git-ignored; both are written and read.
 * @param root project root
 */
export function projectPaths(root: string): { providersDir: string; scratch: string; stateFile: string; ledgerFile: string; provenanceDir: string; scratchAssetsMetaDir: string; imagesMetaDir: string; bakeoffsDir: string; creditsFile: string } {
  const scratch = path.join(root, '.pixelriver');
  return {
    providersDir: path.join(root, 'pixelriver', 'providers'),
    scratch,
    stateFile: path.join(scratch, 'services-state.json'),
    ledgerFile: path.join(scratch, 'spend.jsonl'),
    provenanceDir: path.join(root, 'pixelriver', 'provenance'),
    scratchAssetsMetaDir: path.join(scratch, 'assets-meta'),
    imagesMetaDir: path.join(scratch, 'images-meta'),
    bakeoffsDir: path.join(scratch, 'bakeoffs'),
    creditsFile: path.join(root, 'CREDITS.md'),
  };
}
