// SubagentStart handler: named judges get the isolation rule and reporting contract only.
// Other helpers start with the game in one line, where the wiki's areas live, the
// learnings headings, the stable decisions in force (drafts and retired ones apart), the art targets, the owners and
// brief commands, its time box with the partial-results rule, and the write-back contract (Learning:/Wiki: report lines
// the main agent files; wiki edits and pixelriver wiki learn only for agents that may write). 1,200-4,000 characters;
// nothing outside a PixelRiver project (the dispatcher), nothing on any error. Workflow agents may not fire this hook, so
// workflow prompts keep the brief path.
// Tracks: the helper's run starts in the agent ledger here, by its agent id (agent-auto.mts), and the context's second
// line names it: its pixelriver agent name and track, and, while another track's helpers are out, that they edit this checkout
// too: the helper stages its finished files and the lead commits its track (a helper runs no gate of its own). On Codex
// the lead stages too: its sandbox keeps .git closed, so every git add from a helper would stop and wait for the user.
import { capsOf } from '../budget.mts';
import { ownerIndex, wikiContext } from '../wiki-owners.mts';
import { onSubagentStart } from '../agent-auto.mts';
import { LEAD_TRACK, agentStates } from '../agent-ledger.mts';
import { FRESH_JUDGE } from '../generation-core.mts';
import { count } from '../output.mts';

export const START_MAX = 4000;
/** The area pages named to every helper, when the wiki has them. */
export const AREA_LIST = Object.freeze([
  ['art', 'art/direction.md'],
  ['audio', 'audio/direction.md'],
  ['controls and feel', 'design/controls.md'],
  ['core loop', 'design/core-loop.md'],
  ['scope and asked for', 'design/scope.md'],
  ['content', 'design/progression.md'],
  ['screens', 'ui/flow.md'],
  ['code map', 'tech/stack.md'],
  ['checks', 'tech/verification.md'],
  ['plan', 'plan.md'],
]);
/** Decision statuses that no longer hold. */
const RETIRED = new Set(['deprecated', 'superseded', 'rejected', 'retired']);

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Join items with "; " until `max` characters, then "+N more". */
function joinUpTo(items: string[], max: number) {
  const out = [];
  let used = 0;
  for (const it of items) {
    if (used + it.length + 2 > max) {
      out.push(`+${items.length - out.length} more`);
      break;
    }
    out.push(it);
    used += it.length + 2;
  }
  return out.join('; ');
}

/**
 * The context a helper starts with. `agentType`: the payload's agent_type (a read-only PixelRiver agent gets only the
 * report-line contract, no invitation to edit the wiki).
 */
export function subagentContext(root: string, project: Record<string, any> | null, { agentType = null, run = null, host = null }: { agentType?: string | null; run?: Parameters<typeof trackLine>[1] | null; host?: string | null } = {}) {
  const writeBack = 'Write-back: end your report with one line per fact, "Learning: <area>: …" (a gotcha or tool workaround with its exact command or location) or "Wiki: <page>: …"; the main agent files them.';
  // A blind first read must precede even the title, wiki headings and other agents' notes.
  if (isReadOnlyAgent(agentType)) return [FRESH_JUDGE.instructions, writeBack].join('\n');
  const ctx = wikiContext(root);
  const p = project ?? ctx.project;
  const index = ownerIndex(root);
  const w = (rel: string) => `${index.wikiRel}/${rel}`;
  const game = index.pages['game.md'];
  const lines = [`PixelRiver game project: ${clip(`${p?.title ?? game?.title ?? 'this game'}${game?.description ? `: ${game.description}` : ''}`, 360)}`];
  const tl = run ? trackLine(root, run, { host }) : null;
  if (tl) lines.push(tl);
  lines.push(`Wiki ${index.wikiRel}/ is the source of truth other agents read. Before changing a fact a page owns (a tuning value, an art or design rule, what a file does), read that section; keep the rule or record a superseding decision.`);
  const areas = AREA_LIST.filter(([, rel]) => index.pages[rel]).map(([name, rel]) => `${name} ${w(rel)}`);
  const entities = Object.keys(index.pages).filter((r) => /^(?:world\/|design\/mechanics\/)/.test(r)).length;
  if (areas.length) lines.push(`Area pages: ${areas.join('; ')}${entities ? `; ${count(entities, 'entity page')} under world/ and design/mechanics/` : ''}.`);
  if (index.learnings.length) lines.push(`Learnings in ${w('learnings.md')} (read your area's entries in full first): ${joinUpTo(index.learnings.map((l) => l.title), 900)}.`);
  else lines.push(`Learnings: ${w('learnings.md')} has no entries yet.`);
  const status = (d: { status: string | null }) => String(d.status ?? '').trim().toLowerCase();
  const old = index.decisions.filter((d) => d.supersededBy || RETIRED.has(status(d)));
  const stable = index.decisions.filter((d) => !old.includes(d) && status(d) === 'stable');
  const drafts = index.decisions.filter((d) => !old.includes(d) && !stable.includes(d));
  if (stable.length) lines.push(`Decisions in force: ${joinUpTo(stable.map((d) => d.title), 700)}.`);
  if (drafts.length) lines.push(`Draft decisions, not settled yet (read the page before relying on one): ${joinUpTo(drafts.map((d) => d.title), 300)}.`);
  if (old.length) lines.push(`Superseded or deprecated (do not follow): ${joinUpTo(old.map((d) => d.title), 300)}.`);
  if (index.targets.length) lines.push(`Art target frames: ${joinUpTo(index.targets, 400)}.`);
  lines.push('Which page owns a file: pixelriver wiki owners <file>. One brief for your task: pixelriver wiki brief <area|page|file> --for code|assets|review.');
  const minutes = capsOf(p).agentMinutes;
  lines.push(`Time box: ${minutes} min unless your prompt says otherwise. When it runs out, finish the item in hand, write what is left in your notes and report.`);
  lines.push(`${writeBack} Where your task lets you write: edit the wiki rows you change, and record a gotcha yourself with pixelriver wiki learn "<area>: <title>" --symptom "…" --cause "…" --fix "…".`);
  return clip(lines.join('\n'), START_MAX);
}

/**
 * The helper's ledger line: its pixelriver agent name and track, its notes file, and, while another track's helpers are out,
 * that they edit this checkout too and that the lead commits its track once it stages its files. On Codex it says to leave
 * git to the lead, other tracks or not. Null for a run with no name.
 */
export function trackLine(root: string, run: { name: string; track?: string; notes?: string | null }, { host = null }: { host?: string | null } = {}) {
  if (!run?.name) return null;
  const track = run.track ?? LEAD_TRACK;
  const others = agentStates(root).filter((a) => a.name !== run.name && a.track !== track);
  const byTrack = [...new Set(others.map((a) => a.track))].map((t) => `${t}: ${others.filter((a) => a.track === t).map((a) => a.name).slice(0, 3).join(', ')}`);
  const head = `PixelRiver ledger: you are helper ${run.name} (${track} track); the host records your end${run.notes ? `; your notes file is ${run.notes} (end it with "Done: <one-line result>")` : ''}.`;
  const beside = byTrack.length ? ` Other tracks' helpers edit this checkout at the same time (${byTrack.join('; ')}): their half-done edits are not yours to fix.` : '';
  if (host === 'codex') return `${head}${beside} Leave git to the lead, whatever your prompt says: Codex's sandbox keeps .git closed, so a git add or commit from you stops and waits for the user. Name your finished files in your report; the lead stages and commits them.`;
  if (!beside) return head;
  return `${head}${beside} When your files are done, git add them; the lead commits the ${track} track on its own.`;
}

/** PixelRiver's read-only agents (plugin/agents): they never edit the wiki, so they only report Learning:/Wiki: lines. */
export const READ_ONLY_AGENTS = Object.freeze(['critic', 'review-lens', 'skeptic', 'auditor', 'target-scorer', 'scene-reviewer', 'player']);

/** Is `agentType` (a payload's agent_type: "pixelriver:critic", "critic") one of PixelRiver's read-only agents? */
export function isReadOnlyAgent(agentType: unknown) {
  if (typeof agentType !== 'string') return false;
  return READ_ONLY_AGENTS.includes(agentType.trim().toLowerCase().replace(/^pixelriver[:-]/, ''));
}

/**
 * The handler.
 */
export async function handle(ctx: { event: string; host?: string; payload: any; root: string; project?: any; now?: Date | number }): Promise<null | { context: string }> {
  if (!ctx?.root) return null;
  let run = null;
  try {
    run = onSubagentStart(ctx.root, ctx.payload ?? {}, { project: ctx.project ?? null, now: ctx.now });
  } catch {
    run = null; // the ledger is best effort: the context still goes out
  }
  return { context: subagentContext(ctx.root, ctx.project ?? null, { agentType: ctx.payload?.agent_type ?? null, run, host: ctx.host ?? null }) };
}
