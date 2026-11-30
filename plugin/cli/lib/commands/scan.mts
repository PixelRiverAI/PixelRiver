// `pixelriver scan [paths…] [--staged] [--json]`: search a build folder (default dist/), its source maps, or the staged git
// files for the exact stored key values in the encodings the redactor knows (not: a key split by string concatenation,
// UTF-16 text, hex; see services/scan.mts). It reports `file:offset → credential name`, never a value, and exits 1 on
// any hit. Anything it could not search makes the result INCOMPLETE (complete: false) without changing the exit code.
// Run it before shipping (pixelriver-verify) and from a pre-commit hook (--staged).
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { CliError, usage } from '../output.mts';
import { projectRootOf } from '../services/extend.mts';
import { DEFAULT_SCAN_PATHS, gatherSecrets, isIncomplete, renderScan, scanForSecrets } from '../services/scan.mts';
import { toPosix } from '../paths.mts';
import type { CommandContext } from './index.mts';

/** Flags that never take a value (registered in commands/index.mts, so `--staged dist` keeps `dist` a path). */
export const SCAN_BOOLEANS = Object.freeze(['staged']);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
/** What tests may inject. */
const DEPS = Object.freeze(['git', 'platform', 'maxBytes']);

const plain = (s: unknown) => String(s ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').slice(0, 120);

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> }) {
  for (const [name, value] of Object.entries(ctx.flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (!SCAN_BOOLEANS.includes(name)) usage('pixelriver scan takes [paths…], --staged and --json');
    if (typeof value !== 'boolean') usage(`--${name} takes no value`);
  }
  const staged = ctx.flags.staged === true;
  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  const projectRoot = projectRootOf(ctx.cwd);
  const base = projectRoot ?? ctx.cwd;

  const given = ctx.argv;
  const paths = staged ? given : (given.length ? given : DEFAULT_SCAN_PATHS).map((p) => path.resolve(given.length ? ctx.cwd : base, p));
  if (!staged) {
    // A typo, or a build that has not run, must not look like a clean scan.
    const missing = paths.filter((p) => {
      try {
        lstatSync(p);
        return false;
      } catch {
        return true;
      }
    });
    if (missing.length) {
      const names = missing.map((p) => plain(toPosix(path.relative(ctx.cwd, p) || '.'))).join(', ');
      throw new CliError(`${names} ${missing.length === 1 ? 'does' : 'do'} not exist, so there is nothing to scan`, 1, {
        error: { code: 'scan-path-missing', fix: given.length ? 'check the path' : 'build the game first (npm run build), or name the folder to scan: pixelriver scan <folder>' },
      });
    }
  }

  const { secrets, unreadable } = deps.secrets ? { secrets: deps.secrets, unreadable: [] } : await gatherSecrets({ projectRoot, env, ...(deps.backends ? { backends: deps.backends } : {}), ...(deps.cards ? { cards: deps.cards } : {}) });
  const extra = Object.fromEntries(DEPS.filter((k) => deps[k] !== undefined).map((k) => [k, deps[k]]));
  const res = await scanForSecrets({ paths, staged, secrets, cwd: staged ? ctx.cwd : base, env, ...extra });

  const what = staged ? 'the staged files' : given.length ? given.map(plain).join(', ') : DEFAULT_SCAN_PATHS.join(', ');
  return {
    data: { ok: res.hits.length === 0, complete: !isIncomplete(res, unreadable), staged, scanned: res.scanned, secretsKnown: res.secretsKnown, hits: res.hits, skipped: res.skipped, excluded: res.excluded, unreadable, missing: res.missing },
    text: renderScan(res, { staged, what, unreadable }),
    exitCode: res.hits.length ? 1 : 0,
  };
}
