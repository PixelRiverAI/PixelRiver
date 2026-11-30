// The asset pipeline gate: a game whose look needs generated or bake-off assets starts making them before content is
// built on stand-ins. Without it a build can finish every section on code-made stand-ins while its character
// bake-off has not started, leaving every production model for one late task. The gate is read by the commit gate (an
// M2+ commit) and by `pixelriver milestone close` (any milestone): both refuse while an aspect that needs the pipeline shows
// no start.
//
// An aspect needs the pipeline when pixelriver/project.json `aspects.<name>` is a bake-off (`mode: bakeoff`) or names a
// generating service as its source (Meshy, Tripo, an image, voice or music generator). It has started when any of:
//   - a bake-off folder for it exists (.pixelriver/bakeoffs/<aspect>/, `pixelriver bakeoff new`)
//   - art/direction.md `## Art trial` has an entry for it (pending, accepted or rejected)
//   - a provenance record names its source's provider (an asset of it was made through PixelRiver)
// A user who wants it later writes "Asset pipeline later: <reason>" in art/direction.md (a real reason, not a
// placeholder); the gate then notes it instead of refusing.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { field, isRecord } from './guards.mts';
import { artTrialFor, readArtTrial } from './model.mts';

/** Sources that generate assets: slow (minutes per model, rigging, music) and paid, so they start early. */
export const GENERATOR_RE = /\b(meshy|tripo|openai|elevenlabs|fal|replicate|stability|leonardo|rodin|hyper3d|luma|kling|runway|suno|udio|gemini|comfyui|codex-native-image|recraft|ideogram|midjourney)\b/i;
const LATER_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?asset pipeline later(?:\*\*|__)?\s*:\s*(.+)$/im;
const NOT_A_REASON_RE = /^\s*(?:<[^>]*>|none|n\/?a|tbd|todo|why|reason|later)?\s*[.!…]*\s*$/i;
const MAX_PROVENANCE_FILES = 4000;

/** The providers a source string names ("blender.cli + meshy.3d-gen" → ['meshy']), lower case. */
function providersOf(source: unknown) {
  return [...String(source ?? '').matchAll(new RegExp(GENERATOR_RE.source, 'gi'))].map((m) => m[1].toLowerCase());
}

/**
 * The aspects that need the asset pipeline: `{ aspect, why, providers }` for each bake-off aspect and each aspect whose
 * source names a generating service.
 */
export function pipelineAspects(project: Record<string, any> | null) {
  const aspects = isRecord(project?.aspects) ? project!.aspects : {};
  const out = [];
  for (const [aspect, a] of Object.entries(aspects)) {
    if (!isRecord(a)) continue;
    const providers = providersOf(a.source);
    if (a.mode === 'bakeoff') out.push({ aspect, why: 'a bake-off', providers });
    else if (providers.length) out.push({ aspect, why: `source ${String(a.source).trim()}`, providers });
  }
  return out;
}

/** Providers named by the provenance records under pixelriver/provenance/ (lower case). */
function provenanceProviders(root: string) {
  const seen = new Set<string>();
  let count = 0;
  const walk = (dir: string) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (count > MAX_PROVENANCE_FILES) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.json')) {
        count++;
        try {
          const rec: unknown = JSON.parse(readFileSync(p, 'utf8'));
          for (const k of [field(rec, 'provider'), String(field(rec, 'capability') ?? '').split('.')[0]]) if (typeof k === 'string' && k) seen.add(k.toLowerCase());
        } catch {
          /* unreadable record: skipped */
        }
      }
    }
  };
  walk(path.join(root, 'pixelriver', 'provenance'));
  return seen;
}

/** The "Asset pipeline later: <reason>" line of art/direction.md, or null. */
export function pipelineLater(text: unknown) {
  const m = LATER_RE.exec(String(text ?? ''));
  if (!m) return null;
  const reason = m[1].replace(/[*_`]/g, '').trim();
  return NOT_A_REASON_RE.test(reason) || reason.replace(/[^a-z]/gi, '').length < 3 ? null : reason;
}

/**
 * Where the asset pipeline stands: `{ needed, started, missing, later }`. `started` and `missing` hold
 * `{ aspect, why, evidence? }`; `later` is the recorded reason to start it later, or null.
 * @param root the project root
 */
export function assetPipeline(root: string, project: Record<string, any> | null, { wikiRoot = path.join(root, 'pixelriver', 'wiki') }: { wikiRoot?: string } = {}) {
  const needed = pipelineAspects(project);
  if (!needed.length) return { needed, started: [], missing: [], later: null };
  let trials: ReturnType<typeof readArtTrial> = { found: false, trials: [] };
  try {
    trials = readArtTrial(root, wikiRoot);
  } catch {
    trials = { found: false, trials: [] };
  }
  let direction = '';
  try {
    direction = readFileSync(path.join(wikiRoot, 'art', 'direction.md'), 'utf8');
  } catch {
    direction = '';
  }
  const providers = provenanceProviders(root);
  const bakeoffs = path.join(root, '.pixelriver', 'bakeoffs');
  const started: Array<ReturnType<typeof pipelineAspects>[number] & { evidence?: string }> = [];
  const missing: typeof started = [];
  for (const n of needed) {
    let evidence: string | null = null;
    const folder = path.join(bakeoffs, n.aspect);
    if (existsSync(folder) && statSync(folder).isDirectory()) evidence = `bake-off .pixelriver/bakeoffs/${n.aspect}/`;
    const trial = evidence ? null : artTrialFor(trials, n.aspect).trial;
    if (trial) evidence = `art trial "${trial.family}" (${trial.state})`;
    const made = evidence ? null : n.providers.find((p) => providers.has(p));
    if (made) evidence = `a ${made} asset in pixelriver/provenance/`;
    (evidence ? started : missing).push(evidence ? { ...n, evidence } : n);
  }
  return { needed, started, missing, later: pipelineLater(direction) };
}

/** The refusal (or note) text for aspects whose pipeline has not started. */
export function pipelineText(p: ReturnType<typeof assetPipeline>, what: string) {
  const list = p.missing.map((m) => `${m.aspect} (${m.why})`).join(', ');
  return `${what} while the asset pipeline has not started for ${list}: start it before building more on stand-ins (pixelriver bakeoff new <aspect> for a bake-off, or the art trial's representative asset; generated models, rigs and music run in the background, /pixelriver:asset-fanout or an asset worker). pixelriver-target-art art-trial.md §8; to start it later on purpose, write "Asset pipeline later: <reason>" in art/direction.md`;
}
