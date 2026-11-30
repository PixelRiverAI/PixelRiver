// `pixelriver lease [show | take | release]`: which session drives the build (../build-lease.mts). `show` names the holder;
// `take` moves the lease to this session (its id from the host: Claude Code's CLAUDE_CODE_SESSION_ID, Copilot's
// COPILOT_AGENT_SESSION_ID; under Codex, and anywhere the PreToolUse hook runs, the hook takes it with the payload's
// session id as the command starts); a take holds while fresh (another session's build commands are refused). With no
// id anywhere `take` cannot name this session: a fresh lease of another session stays and the command fails
// (lease-not-moved: an exit 0 would read as a move that did not happen), a stale one is released so the next build
// command takes it; `release` hands it back the same way, from any session.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { LEASE_FILE, LEASE_STALE_MIN, agoText, envSession, leaseState, leaseStatusLine, readLease, releaseLease, shortId, touchLease } from '../build-lease.mts';
import { CliError, usage } from '../output.mts';
import { findProjectRoot, PROJECT_FILE } from '../project.mts';

const USAGE = 'usage: pixelriver lease [show | take | release] [--json]';
const FLAGS = ['json', 'cwd', 'help'];
/** A lease the hook wrote for a `pixelriver lease take` this recently is read as this command's take (most likely). */
const HOOK_TAKE_MS = 60_000;

/** The lease file could not be written: the command fails instead of reporting a move that did not happen. */
const unwritten = (error: unknown) => new CliError(`could not write ${LEASE_FILE} (${error}): the lease did not move`, 1, { error: { code: 'lease-unwritten' } });

export async function run({ argv, flags, cwd, env = process.env }: { argv: string[]; flags: Record<string, string | boolean>; cwd: string; env?: Record<string, string | undefined> }) {
  for (const k of Object.keys(flags)) if (!FLAGS.includes(k)) usage(USAGE);
  const [sub = 'show', ...extra] = argv;
  if (extra.length || !['show', 'take', 'release'].includes(sub)) usage(USAGE);
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project' } });
  const now = new Date();
  if (sub === 'show') {
    const line = leaseStatusLine(root, { now }) ?? 'build lease: none yet: the first build command (pixelriver milestone close, scenario run --commit, wiki tick plan.md, wave keep, scene record, stage=building) takes it';
    return { data: { lease: readLease(root), state: leaseState(root, { now }) }, text: line };
  }
  if (sub === 'release') {
    const error = releaseLease(root, { now });
    if (error) throw unwritten(error);
    return { data: { released: true }, text: 'build lease released: the next session to run a build command takes it' };
  }
  const me = envSession(env);
  if (me) {
    // stored as the command (other sessions read it in their lines); "this session" is said only to the holder, below
    const r = touchLease(root, { ...me, by: 'pixelriver lease take', now, explicit: true, via: 'cli' });
    if (!r.lease) throw unwritten(r.error ?? 'no write');
    return { data: { lease: r.lease, from: r.from }, text: `this session (${shortId(me.session)}, ${me.host}) now drives the build${r.from ? `; session ${shortId(r.from.session)} held it (active ${r.from.at}): tell it to stop building` : ''}` };
  }
  const held = readLease(root);
  const heldMs = held ? now.getTime() - Date.parse(held.at) : null;
  // a lease dated ahead of this clock is no hook's take of a moment ago: it falls through to the release below
  if (held && heldMs !== null && held.by === 'pixelriver lease take' && held.via !== 'cli' && heldMs >= 0 && heldMs < HOOK_TAKE_MS) {
    return { data: { lease: held }, text: `session ${shortId(held.session)}${held.host ? ` (${held.host})` : ''} now drives the build (a PixelRiver hook took it for a pixelriver lease take under a minute ago, most likely this one; with no session id here this command cannot tell which session ran it: pixelriver lease shows the holder)` };
  }
  const st = leaseState(root, { now });
  if (st.lease && st.fresh) {
    // nothing moved: a failure, so a caller that reads only the exit code never goes on as the driver
    const holder = `session ${shortId(st.holder)}${st.lease.host ? ` (${st.lease.host})` : ''}`;
    throw new CliError(`the lease did not move: no session id is known here (no PixelRiver hook ran for this command and the host sets none), and ${holder} holds it, last active ${agoText(st.ageMin)}: pixelriver lease release (from any session) hands it back; the next build command here then takes it (until then, or until it has been quiet ${LEASE_STALE_MIN} minutes, that session stays the driver)`, 1, { lease: st.lease, released: false, error: { code: 'lease-not-moved' } });
  }
  const error = releaseLease(root, { now, by: 'pixelriver lease take (no session id here)' });
  if (error) throw unwritten(error);
  return { data: { released: true }, text: 'no session id is known here (no PixelRiver hook ran for this command and the host sets none): the lease is released, so the next build command this session runs takes it' };
}
