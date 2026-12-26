// PermissionRequest handler (Codex): a command is about to ask for approval. In a hands-off build whose user has not written
// for AWAY_MIN minutes, nobody would answer, and the whole task would wait until they are back (one build stood still for
// nearly ten hours at a process lookup). The request is turned down instead, with what to do, and kept so that the user's
// next message brings it up (prompt-submit.mts). PixelRiver never approves anything here: it turns down or says nothing. It
// says nothing in any other build, while the user may be at the keyboard, when Codex's reviewer answers ("Approve for
// me"), and when who answers or when the user last wrote is not known. Claude Code has the event too, and its hook file does
// not register it: its modes are its own.
import { taskApprover, noteDeclined } from '../codex-approvals.mts';
import { commandLabel } from '../activity.mts';
import { field } from '../guards.mts';
import { ownerLastWrote } from '../listening.mts';

/** The user counts as away after this long without a message. */
export const AWAY_MIN = 5;

/** The request in a few words: its command, shortened and with secrets masked, else the tool. */
function requestLabel(payload: Record<string, unknown>): string {
  const command = commandLabel(field(payload.tool_input, 'command'));
  return command || (typeof payload.tool_name === 'string' ? payload.tool_name.slice(0, 80) : 'a tool call');
}

export async function handle(ctx: { host: string; payload: Record<string, unknown>; root: string; project?: unknown; now: Date }): Promise<{ decision: 'deny'; reason: string } | null> {
  const { host, payload, root, project, now } = ctx;
  if (host !== 'codex' || field(project, 'handsOff') !== true) return null;
  const wrote = ownerLastWrote(root);
  const away = wrote === null ? null : Math.floor((now.getTime() - wrote) / 60_000);
  if (away === null || away < AWAY_MIN || taskApprover(payload.transcript_path) !== 'user') return null;
  noteDeclined(root, requestLabel(payload), now);
  return {
    decision: 'deny',
    reason: `PixelRiver: not run. This build is hands-off and the user last wrote ${away} min ago, so nobody is here to approve it. Do not ask for it again. `
      + 'Do the job inside the sandbox (pixelriver guide host-codex), or leave it, note it for your report and go on with the next task. A git commit waits too: the '
      + 'files stay in the folder. PixelRiver brings this up when the user writes again.',
  };
}
