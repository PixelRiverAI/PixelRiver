// The gates before production spend: what `pixelriver gates` prints and the asset-fanout workflow obeys.
//   core loop: bulk art waits until the owner has judged the core loop (the art trial, its bake-offs and one
//     representative per family, never waits for it) (pixelriver/wiki/verdicts.md, area
//     core-loop: accepted, mixed or skipped opens it; a rejection keeps it shut until the loop is fixed and judged
//     again). A hands-off build or an unattended run never waits: the gate is open as a stand-in (measured feel, and
//     the final note says "not judged by you"). Art drawn in code and reference-only families never wait.
//   art trial: a family whose method makes 3D models waits for an accepted `## Art trial` entry that covers it
//     (art/direction.md, model.mts parseArtTrial); while none is accepted, one such family per run may go ahead as the
//     representative, so the trial itself can be made. With no trial recorded, `trialNotNeeded` says why none is
//     needed: the section's "n/a: <reason>" line, or every given family drawn in code or reference only.
// familyGo is kept in step with the copy in workflows/asset-fanout.js (a workflow script imports nothing).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readArtTrial } from './model.mts';
import { CliError } from './output.mts';
import { PROJECT_FILE, readProject } from './project.mts';
import { grantedProject } from './machine-record.mts';
import { CORE_LOOP, areaState, handsOffReason, readVerdicts } from './verdicts.mts';
import { artRecordState, wikiRootFor } from './wiki.mts';
import type { Verdict } from './verdicts.mts';

/**
 * Methods that make no bulk art: the method classes "drawn in code" and "reference only", and clear phrasings of them
 * (made / drawn / written in code, procedural(ly), code art, code-drawn). A word such as canvas, svg, css or shader is
 * no such phrasing: "gpt-image sprites for the canvas game" spends.
 */
export const NO_SPEND_METHOD_RE = /\b(?:made|drawn|written) in code\b|\breference only\b|\bprocedural(?:ly)?\b|\bcode[- ]art\b|\bcode-drawn\b/i;
/** Words that name generation: a method with one of them is never no-spend, whatever else it says. */
export const GENERATION_METHOD_RE = /\bgenerat|\bimage[- ]models?\b|\bapis?\b|\bprompt|-to-3d\b|-to-model\b/i;
/** Methods that make 3D models (generic words and the method classes, never a product name). */
export const MODEL_METHOD_RE = /\b3d\b|\b3-d\b|-to-3d\b|-to-model\b|\b3d[- ]?(?:models?|gen)|\.glb\b|\bglb\b|\bgltf\b|\brigg(?:ed|ing)\b|\bskinned\b|\bmesh(?:es)?\b|\bimported model\b|\brigged and animated model\b|\btextured production model\b/i;

/** Whether a method makes no bulk art (no generation word and no 3D model in it). */
export const noSpendMethod = (method: string) => NO_SPEND_METHOD_RE.test(method) && !GENERATION_METHOD_RE.test(method) && !MODEL_METHOD_RE.test(method);

/**
 * The core-loop gate: `{ state: 'open'|'pending'|'rejected', why, standIn }`.
 */
export function coreLoopGate(verdicts: Array<Verdict>, { project = null, env = process.env }: { project?: Record<string, any> | null; env?: Record<string, string | undefined> } = {}) {
  const nobody = handsOffReason(project, env);
  const s = areaState(verdicts, CORE_LOOP);
  if (s.state === 'accepted' || s.state === 'mixed') return { state: 'open', why: `the owner judged the core loop (${s.state})`, standIn: false };
  if (s.state === 'skipped') return { state: 'open', why: 'the owner skipped the core-loop check (recorded)', standIn: false };
  if (nobody) return { state: 'open', why: `${nobody}: the measured feel stands in, and the final note says the owner has not judged the core loop`, standIn: true };
  if (s.state === 'rejected') return { state: 'rejected', why: 'the owner rejected the core loop: fix the loop and run pixelriver play --checkpoint core-loop again before bulk art', standIn: false };
  return { state: 'pending', why: 'the owner has not judged the core loop yet: run pixelriver play --checkpoint core-loop (or record their words with pixelriver wiki verdict … --on core-loop)', standIn: false };
}

/**
 * Whether one family may be made now: `{ go: 'yes'|'trial'|'no', why }`. 'trial' is a 3D family with no accepted art
 * trial: it may go as the run's one representative.
 */
export function familyGo(family: { name: string; method?: string }, gates: { coreLoop: { state: string; why: string }; trials: Array<{ slug: string; covers: string[]; state: string }> }) {
  const method = String(family?.method ?? '');
  if (noSpendMethod(method)) return { go: 'yes', why: 'no bulk spend (drawn in code or reference only)' };
  const f = slug(family.name);
  const named = (s: string) => s && (s === f || `-${f}-`.includes(`-${s}-`) || `-${s}-`.includes(`-${f}-`));
  const trial = gates.trials.find((t) => named(t.slug)) ?? gates.trials.find((t) => (t.covers ?? []).some(named));
  // the art trial (its bake-offs and one representative per family) never waits for the core-loop verdict: only bulk
  // does (held too, every paid asset would wait for a user who has not played yet, and the art would arrive last)
  if (gates.coreLoop.state !== 'open') {
    if (trial?.state === 'accepted') return { go: 'no', why: `${gates.coreLoop.why}; the art trial is done, so the rest is bulk and waits` };
    if (gates.coreLoop.state === 'rejected' || trial?.state === 'rejected') return { go: 'no', why: trial?.state === 'rejected' ? `art trial "${trial.slug}" was rejected: remake the representative and accept it before the rest` : gates.coreLoop.why };
    return { go: 'trial', why: `${gates.coreLoop.why}; until then only the art trial goes ahead (its bake-offs and one representative), bulk waits` };
  }
  if (!MODEL_METHOD_RE.test(method)) return { go: 'yes', why: 'not a 3D model family' };
  if (trial?.state === 'accepted') return { go: 'yes', why: `art trial "${trial.slug}" accepted` };
  if (trial?.state === 'rejected') return { go: 'no', why: `art trial "${trial.slug}" was rejected: remake the representative and accept it before the rest` };
  return { go: 'trial', why: trial ? `art trial "${trial.slug}" is still pending: only the representative may be made` : 'no art trial covers it yet: make one representative first (pixelriver-target-art references/art-trial.md)' };
}

/** A method, or an n/a reason, that makes no art: reference only. */
const REFERENCE_ONLY_RE = /\breference only\b/i;

/**
 * Why no art trial is needed, or null: the `## Art trial` section's "n/a: <reason>" (a reason that names art drawn in
 * code reads "drawn in code"), else, when families are given and none spends (noSpendMethod), "drawn in code" (or
 * "reference only" when every one is). Null when a family given spends: it needs its trial.
 */
function trialNotNeeded(wikiRoot: string, families: Array<{ name: string; method?: string }>): string | null {
  if (families.some((f) => !noSpendMethod(f.method ?? ''))) return null;
  let text: string | null = null;
  try {
    text = readFileSync(path.join(wikiRoot, 'art', 'direction.md'), 'utf8');
  } catch {
    text = null;
  }
  const record = text === null ? null : artRecordState(text, 'art trial');
  if (record?.state === 'waived' && record.reason) return noSpendMethod(record.reason) && !REFERENCE_ONLY_RE.test(record.reason) ? 'drawn in code' : record.reason;
  if (!families.length) return null;
  return families.every((f) => REFERENCE_ONLY_RE.test(f.method ?? '')) ? 'reference only' : 'drawn in code';
}

const slug = (s: unknown) => String(s ?? '').toLowerCase().replace(/[`*_]/g, '').replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/**
 * The gates of a project, and each family's go when families are given.
 * @param root the project root (holds pixelriver/project.json)
 */
export function gateStates(root: string, { families = [], env = process.env }: { families?: Array<{ name: string; method?: string }>; env?: Record<string, string | undefined> } = {}) {
  // a project.json that does not parse fails the gates: read as "no project" it would hide hands-off and the wiki path
  let project = null;
  if (existsSync(path.join(root, PROJECT_FILE))) {
    try {
      // a hands-off build opens the core-loop gate only where the user gave that yes (machine-record.mts)
      project = grantedProject(root, readProject(root), { env });
    } catch (err) {
      throw new CliError(`the gates cannot be read: ${err instanceof Error ? err.message : String(err)}`, 1, { error: { code: 'project-unreadable' } });
    }
  }
  const coreLoop = coreLoopGate(readVerdicts(root), { project, env });
  const wikiRoot = wikiRootFor(root, project);
  const trials = readArtTrial(root, wikiRoot).trials.map((t) => ({ family: t.family, slug: t.slug, covers: t.covers, state: t.state }));
  const gates = { coreLoop, trials };
  return { ...gates, trialNotNeeded: trials.length ? null : trialNotNeeded(wikiRoot, families), families: families.map((f) => ({ name: f.name, method: f.method ?? '', ...familyGo(f, gates) })) };
}
