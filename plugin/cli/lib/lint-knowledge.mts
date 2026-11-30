// Wiki lint rules for what the wiki must hold of the owner's words (a lint module: wiki.mts loads it and calls
// lintRules):
//   - decision-unfiled: a brief.md block with the owner's words (an Answer, a Relayed message, or a request whose words
//     are another session's message quoting the owner) that no decision page cites, no `pixelriver wiki request --at` plan
//     covers and no "no decision: <why>" line marks; the message gives the `pixelriver wiki decision` command;
//   - bakeoff-open: a bake-off whose review ran but that nobody picked (`pixelriver bakeoff pick` never ran); at Finishing,
//     any bake-off not decided or given up (`pixelriver bakeoff drop`). The message names the candidate a decision page or
//     the owner's words already name, else the command the bake-off's state allows.
// Warnings while building; errors at Finishing. Built on wiki-unfiled.mts; synchronous.
// And two warnings on what agents read of that knowledge, at any stage:
//   - agents-block-past-codex-limit: the PixelRiver block in AGENTS.md ends past the bytes Codex reads of the AGENTS.md
//     chain (agents-block.mts codexBlockReach), or an AGENTS.override.md hides it;
//   - learnings-size: learnings.md past LEARNINGS_BYTES_MAX, more than one tool read shows whole.
import { codexBlockReach, codexReachWarning } from './agents-block.mts';
import { BRIEF_FILE } from './wiki.mts';
import { blockWords, unfiledItems } from './wiki-unfiled.mts';
import type { LintContext } from './wiki.mts';

/**
 * learnings.md bytes past which learnings-size warns: about 16k tokens, under the Read tool's whole-file limit (about
 * 25k tokens) and well past what one command shows an agent (output.mts HOST_OUTPUT), so the resume reads it through
 * pixelriver wiki brief, which quotes it within LEARNINGS_MAX and always quotes its Open questions.
 */
export const LEARNINGS_BYTES_MAX = 64_000;

type Finding = { path: string; line?: number; rule: string; severity: 'error' | 'warning'; message: string };

/** The warnings on what agents read: the AGENTS.md block against Codex's limit, and learnings.md's size. */
function readingRules(ctx: LintContext): Finding[] {
  const out: Finding[] = [];
  const late = ctx.root ? codexReachWarning(codexBlockReach(ctx.root)) : null;
  if (late) out.push({ path: 'AGENTS.md', rule: 'agents-block-past-codex-limit', severity: 'warning', message: late });
  const page = typeof ctx.readPage === 'function' ? ctx.readPage('learnings.md') : null;
  const bytes = page ? Buffer.byteLength(page.text) : 0;
  if (bytes > LEARNINGS_BYTES_MAX) {
    out.push({
      path: 'learnings.md',
      rule: 'learnings-size',
      severity: 'warning',
      message: `learnings.md is ${Math.round(bytes / 1000)} KB, past ${LEARNINGS_BYTES_MAX / 1000} KB: a whole-file read no longer reaches its end (## Open questions comes last), so agents read it through pixelriver wiki brief <area>; merge entries about the same gotcha into one, cut each to its Symptom, Cause and Fix, and delete the entries whose code is gone`,
    });
  }
  return out;
}

/** @param ctx */
export function lintRules(ctx: LintContext): Finding[] {
  const project = ctx?.project ?? null;
  const severity = ctx?.finishing === true ? 'error' : 'warning';
  if (!ctx) return [];
  const out = readingRules(ctx);
  if (!ctx.root) return out;
  const u = unfiledItems(ctx.root, { wikiRoot: ctx.wikiDir, project });
  for (const d of u.decisions) {
    out.push({
      path: BRIEF_FILE,
      line: d.line,
      rule: 'decision-unfiled',
      severity,
      message: `"${d.heading}" holds the owner's words (${blockWords(d, 80)}) that no decision page cites: ${d.commands.decide}; when it decides nothing: ${d.commands.none}; a change it asks for: pixelriver wiki request --at "${d.time ?? d.heading}" --task "<task> — accept: <observable>"`,
    });
  }
  for (const b of u.bakeoffs) {
    if (!b.judged && ctx?.finishing !== true) continue;
    out.push({
      path: `.pixelriver/bakeoffs/${b.aspect}`,
      rule: 'bakeoff-open',
      severity,
      message: `the ${b.aspect} bake-off (${b.labels.join(' vs ') || 'no candidates'}) is not decided${b.judged ? '' : ' (no review ran)'}${b.agent ? ` (agent judge ${b.agent.tie ? 'tie' : `picked ${b.agent.pick}`}: ${b.agent.means})` : ''}: ${b.command}`,
    });
  }
  return out;
}
