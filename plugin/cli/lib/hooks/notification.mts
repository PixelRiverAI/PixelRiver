// The Notification hook (Claude Code; `pixelriver hook Notification`): the host stopped at a prompt only its terminal
// shows (a command to approve, a question card, an MCP form), so the agent waits on the owner while its last record
// still says "running git push" and, an hour later, "Quiet", with Home telling the owner to say "continue" in a chat
// that cannot hear it. The hook only records that wait in .pixelriver/activity.json (the dispatcher's noteActivity runs
// after this handler): the owner's turn then leads with "Approve the command in your terminal" and the status line
// with "your turn: 1"; the agent's next event (the tool's result or its failure, a prompt, a stop) ends the wait, and so
// does an answered MCP form (elicitation_response, elicitation_complete). PostToolUseFailure is served by this module too
// (hooks/index.mts): a failed call only records, so an approved `git push` that fails is not "approve" forever.
//
// The handler never answers: it returns null for every payload, so the dispatcher prints nothing and no hook here
// allows or denies anything (formatHookOutput prints nothing for this event either). What the hosts send (checked
// against their docs, 2026-11-15):
// - Claude Code: `notification_type` (permission_prompt once a prompt waited about six seconds, so a prompt the owner
//   answers at once never shows; elicitation_dialog and elicitation_url_dialog for an MCP form; agent_needs_input),
//   `message` ("Claude needs your permission to use Bash") and `title`. No tool input: the command comes from the
//   activity record's pending calls.
// - PermissionRequest (Claude Code and Codex) is not registered: it fires before the prompt shows, for prompts answered
//   at once too, and no event follows an approval, so an approved long command would read as "approve" until it ended.
// - Codex ignores the Notification key of hooks.json (its HookEventsToml has named fields and no deny_unknown_fields).
// - Copilot's notification permission_prompt fires for tools that were approved without a prompt too, so
//   copilot-hooks.json does not register it.
import { QUESTION_TOOL_RE } from '../owner-words.mts';

/** The Notification types that mean a prompt waits in the terminal: a permission, an MCP form, a question. */
export const PROMPT_TYPES: readonly string[] = Object.freeze(['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);
/** The Notification types that mean an MCP form was answered: the question it asked no longer waits. */
export const ANSWER_TYPES: readonly string[] = Object.freeze(['elicitation_response', 'elicitation_complete']);

/** What the owner has to do at the prompt: approve a tool call (the tool the message names, when it names one), or answer. */
export type PromptWait = { wait: 'approve' | 'question'; tool: string | null };

/** The tool a permission message names ("Claude needs your permission to use Bash"), or null. */
function toolInMessage(message: unknown): string | null {
  if (typeof message !== 'string') return null;
  const m = /\bpermission to use ([A-Za-z_][\w.:-]{0,63})/.exec(message);
  return m ? m[1] : null;
}

/**
 * The wait a Notification payload stands for, or null when it is no prompt (another notification type, a payload
 * without one). A question tool (AskUserQuestion, request_user_input) is a question to answer, never a call to approve.
 */
export function promptWait(payload: Record<string, unknown>): PromptWait | null {
  const type = payload.notification_type;
  if (typeof type !== 'string' || !PROMPT_TYPES.includes(type)) return null;
  if (type !== 'permission_prompt') return { wait: 'question', tool: null };
  const tool = toolInMessage(payload.message);
  return { wait: tool && QUESTION_TOOL_RE.test(tool) ? 'question' : 'approve', tool };
}

/** True when a Notification payload says an MCP form was answered (or a URL-mode one completed). */
export function promptAnswered(payload: Record<string, unknown>): boolean {
  const type = payload.notification_type;
  return typeof type === 'string' && ANSWER_TYPES.includes(type);
}

/** Records only (the dispatcher writes the activity after it): never a decision, never context. */
export async function handle(): Promise<null> {
  return null;
}
