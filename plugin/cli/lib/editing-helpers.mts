// The helpers out now that edit code: a running, quiet or over-box ledger entry (agent-ledger.mts agentStates) that is
// not a read-only role (a reviewer, critic, auditor, scorer, skeptic, recorder, judge, lens or explorer). scene variants
// runs on the frozen build while they are out (their saves would reload a dev page between variants) and names the
// unstaged edits of theirs its shot includes; wave keep leaves out the files they hold (tracks' per-helper
// ownership: what each edited as the hooks recorded it, and what it claimed with --files) instead of refusing, and
// refuses only while a helper's files cannot be told (started by hand with no --files: no hook records its edits).
import { agentStates, readAgents } from './agent-ledger.mts';
import { findGit, gitSync, repositoryFiltersOf } from './git-exec.mts';
import { anyHelperOut, outHelpersEditing, pathOwners } from './tracks.mts';

/** The time and the most output of helpersEditing's `git diff --name-only`. */
const DIFF_MS = 60_000;
const DIFF_MAX_BYTES = 64 * 1024 * 1024;

/** Roles that read and score but never edit the game (agent-auto.mts's read-only roles, and an explorer). */
const READ_ONLY_ROLE_RE = /review|critic|audit|scor|skeptic|recorder|judge|lens|explore/i;

/** Helpers out now that edit code; [] when the ledger cannot be read. */
export function editingHelpers(root: string, now = new Date()) {
  try {
    return agentStates(root, now).filter((a) => ['running', 'quiet', 'over-box'].includes(a.state) && !READ_ONLY_ROLE_RE.test(a.role ?? ''));
  } catch {
    return [];
  }
}

/**
 * Which of `paths` the editing helpers out now hold (tracks.mts pathOwners: the files each edited, from the hooks'
 * touched record or its transcript, and the globs it claimed with `pixelriver agent start --files`): `held` path -> helper
 * names. `blind`: the editing helpers whose files PixelRiver cannot tell (no hook-recorded agent id and no --files).
 * @param paths project-relative, "/"-separated
 */
export function helperHeldPaths(root: string, paths: string[], now: Date = new Date()): { helpers: ReturnType<typeof editingHelpers>; held: Map<string, string[]>; blind: ReturnType<typeof editingHelpers> } {
  const helpers = editingHelpers(root, now);
  const held = new Map();
  if (!helpers.length) return { helpers, held, blind: [] };
  let runs: ReturnType<typeof readAgents> = [];
  try {
    runs = readAgents(root).filter((r) => !r.doneAt && !r.supersededAt);
  } catch {
    runs = [];
  }
  const runOf = new Map(runs.map((r) => [r.name, r]));
  const blind = helpers.filter((h) => !h.agentId && !(Array.isArray(runOf.get(h.name)?.files) && runOf.get(h.name)!.files!.length));
  const names = new Set(helpers.map((h) => h.name));
  let owners: ReturnType<typeof pathOwners> = new Map();
  try {
    owners = pathOwners(root, { now, paths });
  } catch {
    // no ownership read: every helper is as good as blind
    return { helpers, held, blind: helpers };
  }
  for (const p of paths) {
    const who = (owners.get(p) ?? []).filter((w) => w.out && names.has(w.name)).map((w) => w.name);
    if (who.length) held.set(p, [...new Set(who)]);
  }
  return { helpers, held, blind };
}

/**
 * The helpers still out with unstaged edits in their files (tracks.mts outHelpersEditing), or []: no helper out means
 * no git call. What a working-tree run (a scenario gate, a variants shot) includes of their half-done work. The
 * unstaged paths come from a read-only `git diff` (git-exec.mts gitSync: the reduced environment, and no fsmonitor,
 * textconv or external diff command and no content filter of the repository's own config); [] too when there is no
 * git, the diff fails, or those filters cannot be listed or switched off.
 */
export async function helpersEditing(root: string, env: Record<string, string | undefined> = process.env): Promise<Array<{ name: string; track: string; files: string[] }>> {
  if (!anyHelperOut(root)) return [];
  const bin = findGit(root, env);
  if (!bin) return [];
  const filters = repositoryFiltersOf(root, bin, env);
  if (filters === null) return [];
  const r = gitSync(bin, root, ['diff', '--name-only', '-z', '--no-color', '--relative'], { env, timeout: DIFF_MS, maxBuffer: DIFF_MAX_BYTES, filters });
  return !r.error && r.status === 0 ?outHelpersEditing(root, r.stdout.split('\0').filter(Boolean)) : [];
}
