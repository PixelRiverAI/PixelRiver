// Asset lint rules for `pixelriver wiki lint` (the loader in wiki.mts imports this module and calls
// `lintRules(ctx)`): how the game's assets were sourced, read from pixelriver/project.json, the bake-off folders under
// .pixelriver/bakeoffs/ and the wiki. Findings use wiki.mts's shape plus a severity. A file that is missing or cannot be read
// counts as absent; nothing here throws for one.
//
//   audio-bakeoff-missing (warning): the user chose bake-offs (sourcing.default bakeoff), but no audio aspect has a
//     bake-off and no reason is recorded ("No audio bake-off: <why>" on tech/services.md or audio/direction.md; any
//     case, a table cell, and a reason after a dash or in parentheses count too).
//     Bake-off mode covers audio (pixelriver-services references/bakeoffs.md), so a silent skip narrows the user's choice.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { AUDIO_KINDS, audioKindOf } from './aspect-names.mts';
import { field, isRecord } from './guards.mts';

/** The wiki pages where a reason for running no audio bake-off is written (relative to the wiki folder). */
export const AUDIO_BAKEOFF_REASON_PAGES = Object.freeze(['tech/services.md', 'audio/direction.md']);
/**
 * "no audio bake-off" anywhere in a line, in any case, a table cell included, followed by its reason after a colon, a
 * dash or in parentheses: "No audio bake-off: the owner named ElevenLabs", "…, no audio bake-off (time)".
 */
const NO_AUDIO_BAKEOFF_RE = /\bno\s+audio\s+bake[\s-]?offs?\b(?:\*\*|__)?\s*(?::|[—–-]|\()\s*(?:\*\*|__)?\s*([^|)\n]*)/i;
/** A reason is any real word ("time" counts); a placeholder ("<why>", "none", "TBD", "…") does not. */
const MIN_REASON_LETTERS = 3;
const NOT_A_REASON_RE = /^\s*(?:none|nothing|n\/?a|tbd|todo|why|reason|yet)?\s*[.!…]*\s*$/i;
/** A bake-off's live folder name (`current` names it): the stamp `pixelriver bakeoff new` writes. */
const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{1,3})?$/;

const readText = (file: string) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

type AssetLintContext = {
  root: string; wikiDir?: string; project?: Record<string, unknown> | null; finishing?: boolean; now?: Date;
  readPage?: (rel: string) => ({ text: string } | null);
};

/**
 * Every asset rule's findings for one lint run.
 */
export function lintRules(ctx: AssetLintContext): Array<{ path: string; line?: number; rule: string; message: string; severity: 'error' | 'warning' | 'note' }> {
  return [...audioBakeoffMissing(ctx)];
}

/**
 * `audio-bakeoff-missing`: with `sourcing.default` bakeoff (past the interview), warn when no audio aspect has a
 * bake-off (an `aspects` record that is audio by name or kind and names its bake-off folder, which every recorded
 * decision does, or an audio bake-off folder under .pixelriver/bakeoffs/) and neither reason page holds a
 * "No audio bake-off: <why>" line. A bare `aspects.<aspect>.mode` bakeoff is only the planned mode (settable with
 * `pixelriver project set` before anything ran), so it never counts; the warning names those aspects instead.
 */
export function audioBakeoffMissing(ctx: AssetLintContext): Array<{ path: string; rule: string; severity: 'warning'; message: string }> {
  const project = isRecord(ctx?.project) ? ctx.project : null;
  if (field(field(project, 'sourcing'), 'default') !== 'bakeoff' || project!.stage === 'interviewing') return [];
  if (audioAspectHasBakeoff(project!) || audioBakeoffFolders(ctx.root).length > 0 || audioReasonRecorded(ctx)) return [];
  const planned = plannedAudioBakeoffs(project!);
  return [
    {
      path: AUDIO_BAKEOFF_REASON_PAGES[0],
      rule: 'audio-bakeoff-missing',
      severity: 'warning',
      message:
        'pixelriver/project.json sourcing.default is bakeoff (the user chose bake-offs), but no audio aspect has a bake-off and no reason is recorded' +
        (planned.length ? ` (${planned.slice(0, 5).join(', ')}${planned.length > 5 ? ', …' : ''}: mode bakeoff is planned, but no bake-off has run)` : '') +
        ': ' +
        'run one for the music or sound effects (pixelriver bakeoff new <aspect> --kind music-gen|sfx-gen --brief "<what is needed>"), ' +
        `or write "No audio bake-off: <why>" on ${AUDIO_BAKEOFF_REASON_PAGES.join(' or ')} and tell the user in one line`,
    },
  ];
}

/** The audio aspect records of pixelriver/project.json (audio by name or by kind), as [name, record] pairs. */
function audioAspects(project: Record<string, unknown>) {
  const aspects = isRecord(project.aspects) ? project.aspects : {};
  return Object.entries(aspects).filter(([name, rec]) => isRecord(rec) && (audioKindOf(name) !== null || (AUDIO_KINDS as readonly unknown[]).includes(rec.kind))) as Array<[string, Record<string, unknown>]>; // the filter's isRecord(rec) on this line
}

/** Does an audio aspect record name the bake-off it was decided through (`bakeoff`, written with every decision)? */
function audioAspectHasBakeoff(project: Record<string, unknown>) {
  return audioAspects(project).some(([, rec]) => typeof rec.bakeoff === 'string' && rec.bakeoff.trim() !== '');
}

/** Audio aspects whose planned mode is bakeoff although none has run (no `bakeoff` folder named). */
function plannedAudioBakeoffs(project: Record<string, unknown>) {
  return audioAspects(project).filter(([, rec]) => rec.mode === 'bakeoff').map(([name]) => name);
}

/**
 * The audio bake-offs under .pixelriver/bakeoffs/ (running or decided): a folder whose aspect name is audio, or whose live
 * bakeoff.json says an audio kind (its `kind`, or candidates that are all audio).
 * @param root the project root
 * @returns aspect names
 */
export function audioBakeoffFolders(root: string): string[] {
  if (typeof root !== 'string' || root === '') return [];
  const base = path.join(root, '.pixelriver', 'bakeoffs');
  let names = [];
  try {
    names = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
  return names.filter((name) => audioKindOf(name) !== null || isAudioBakeoff(liveBakeoff(base, name)));
}

/** The live bakeoff.json of an aspect folder (`current` names its stamp), or null. */
function liveBakeoff(base: string, name: string) {
  const stamp = readText(path.join(base, name, 'current'))?.trim();
  if (!stamp || !STAMP_RE.test(stamp)) return null;
  const text = readText(path.join(base, name, stamp, 'bakeoff.json'));
  if (text === null) return null;
  try {
    const data = JSON.parse(text);
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

function isAudioBakeoff(data: Record<string, unknown> | null) {
  if (!data) return false;
  if (typeof data.kind === 'string' && AUDIO_KINDS.includes(data.kind)) return true;
  const kinds = (Array.isArray(data.candidates) ? data.candidates : []).map((c) => (isRecord(c) ? c.kind : null));
  return kinds.length > 0 && kinds.every((k) => typeof k === 'string' && AUDIO_KINDS.includes(k));
}

/** Does a reason page hold "No audio bake-off: <a real reason>" (not a template hint)? */
function audioReasonRecorded(ctx: AssetLintContext) {
  return AUDIO_BAKEOFF_REASON_PAGES.some((rel) => {
    const text = pageText(ctx, rel);
    if (!text) return false;
    return text.split(/\r?\n/).some((line) => {
      if (/TODO\(pixelriver\)/i.test(line)) return false;
      const reason = NO_AUDIO_BAKEOFF_RE.exec(line)?.[1]?.replace(/<[^>]*>/g, ' ') ?? null;
      return reason !== null && !NOT_A_REASON_RE.test(reason) && (reason.match(/[a-z]/gi) ?? []).length >= MIN_REASON_LETTERS;
    });
  });
}

/** A wiki page's text through the lint context (`readPage`), else straight from the wiki folder; null when absent. */
function pageText(ctx: AssetLintContext, rel: string) {
  if (typeof ctx?.readPage === 'function') {
    try {
      const page = ctx.readPage(rel);
      if (page && typeof page.text === 'string') return page.text;
    } catch {
      // unreadable through the context: try the folder below
    }
  }
  const wikiDir = typeof ctx?.wikiDir === 'string' && ctx.wikiDir ? ctx.wikiDir : typeof ctx?.root === 'string' ? path.join(ctx.root, 'pixelriver', 'wiki') : null;
  return wikiDir ? readText(path.join(wikiDir, ...rel.split('/'))) : null;
}
