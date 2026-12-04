// `pixelriver gates [--family "<name>=<method>"]… [--json]`: the gates before production spend (gates.mts). The core loop
// (bulk art and paid content wait for the owner's core-loop verdict, unless hands-off) and the art trial (3D model
// families wait for an accepted representative). The asset-fanout workflow's planner runs it and the workflow obeys it.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { gateStates } from '../gates.mts';
import { CliError, usage } from '../output.mts';
import { findProjectRoot, PROJECT_FILE } from '../project.mts';
import { collectRepeated } from '../args.mts';
import type { CommandContext } from './index.mts';

const USAGE = 'usage: pixelriver gates [--family "<name>=<method>"]… [--json]';
const FLAGS = ['json', 'cwd', 'help', 'family'];
const GO: Record<string, string | undefined> = { yes: 'GO   ', trial: 'TRIAL', no: 'WAIT ' };

/** The gates as text. */
function formatGates(g: ReturnType<typeof gateStates>) {
  const lines = [`core loop: ${g.coreLoop.state} (${g.coreLoop.why})`];
  if (!g.trials.length) lines.push(g.trialNotNeeded ? `art trial: none needed (${g.trialNotNeeded})` : 'art trial: none recorded (art/direction.md ## Art trial)');
  for (const t of g.trials) lines.push(`art trial: ${t.slug} ${t.state}${t.covers.length ? ` (covers ${t.covers.join(', ')})` : ''}`);
  for (const f of g.families) lines.push(`  ${GO[f.go]}  ${f.name}${f.method ? ` (${f.method})` : ''}: ${f.why}`);
  return lines.join('\n');
}

export async function run({ argv, rawArgv = [], flags, cwd }: CommandContext) {
  for (const k of Object.keys(flags)) if (!FLAGS.includes(k)) usage(`pixelriver gates takes --family and --json. ${USAGE}`);
  if (argv.length) usage(USAGE);
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) {
    throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  }
  const families = collectRepeated(rawArgv, 'family').map((v) => {
    const at = v.indexOf('=');
    return at < 0 ? { name: v.trim(), method: '' } : { name: v.slice(0, at).trim(), method: v.slice(at + 1).trim() };
  }).filter((f) => f.name);
  const g = gateStates(root, { families });
  return { data: g, text: formatGates(g) };
}
