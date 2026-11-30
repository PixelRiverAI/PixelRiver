// Nudges for work an agent does by hand that a pixelriver command does better: the PostToolUse handler
// (post-tool.mts) says each kind at most once per session. `regions`: image regions measured with ffmpeg (a crop with
// gray percentiles, an area mean, signalstats, a 1x1 crop that reads a colour) or a script written to do it, which
// `pixelriver scene regions` measures against the lead at matched scale with crop pairs, and `pixelriver pixel sample`
// reads as a hex at a point or rect. Scripts are seen as each host writes them: Claude Code's
// Write/Edit/MultiEdit, Copilot's create/edit (normalized to Write/Edit, with file_text/new_str) and Codex's
// apply_patch (the added lines of each script it adds or updates, also when run through the shell).

import { field } from '../guards.mts';

/** Hand-measured image regions: an ffmpeg crop, gray conversion, area mean or signalstats. */
const HAND_STATS_RE = /\bffmpeg\b[\s\S]*?(?:crop=|signalstats|format=gray|scale=1:1)/i;
const IMAGE_RE = /\.(?:png|jpe?g|webp)\b/i;
const SCRIPT_RE = /\.(?:c?js|mjs|ts|sh|ps1|py)$/i;
/** What a script that measures regions holds: ffmpeg, and a crop, gray conversion or signalstats. */
const scriptMeasures = (text: string) => /\bffmpeg\b/.test(text) && /crop=|signalstats|format=gray/.test(text);

/** The nudges, by kind. */
export const NUDGES = Object.freeze({
  regions:
    "PixelRiver: measuring image regions by hand? pixelriver scene regions <scene> --add <name>=x,y,w,h --px names a part of the lead once; pixelriver scene regions <scene> --capture <png> then gives each region's luma mean/p10/p50/p90/p99, mean colour (chroma, hue), detail and closeness 0-100 against the lead at matched scale, and writes the crop pairs. A colour at a point or rect (a palette hex from a target picture): pixelriver pixel sample <png> --at <name>=x,y or --rect <name>=x,y,w,h.",
});

/** A command or patch field as text: a string, or an argv array ("apply_patch", "<patch>"). */
const textOf = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) ? v.filter((x) => typeof x === 'string').join('\n') : '');

/**
 * The added lines of each script an apply_patch adds or updates ("*** Add File: <path>" / "*** Update File: <path>",
 * then "+" lines), joined per file; files that are not scripts are left out.
 */
export function patchScripts(patch: string): string[] {
  const out: string[] = [];
  let file: string | null = null;
  let lines: string[] = [];
  const flush = () => {
    if (file && SCRIPT_RE.test(file) && lines.length) out.push(lines.join('\n'));
    lines = [];
  };
  for (const line of String(patch).split(/\r?\n/)) {
    const head = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(line);
    if (head) {
      flush();
      file = head[1].trim();
      continue;
    }
    if (/^\*\*\* (?:End Patch|Move to:)/.test(line)) continue;
    if (file && line.startsWith('+')) lines.push(line.slice(1));
  }
  flush();
  return out;
}

/**
 * The nudge a tool call earns: `regions` for a shell command that runs ffmpeg region stats on an image, or for a
 * script written with them (a stat.cjs or pair.cjs) by any host's write, edit or patch tool; never for pixelriver's own
 * commands. Null otherwise.
 * @param payload the normalized payload
 */
export function handNudge(payload: any): keyof typeof NUDGES | null {
  const tool = payload?.tool_name;
  const input = payload?.tool_input ?? {};
  if (tool === 'apply_patch') {
    const patch = ['input', 'patch', 'command'].map((k) => textOf(input[k])).find((x) => /\*\*\* (?:Add|Update) File:/.test(x)) ?? '';
    return patchScripts(patch).some(scriptMeasures) ? 'regions' : null;
  }
  if (tool === 'Bash' || tool === 'PowerShell') {
    const cmd = textOf(input.command);
    // Codex can run apply_patch through the shell
    if (/\*\*\* Begin Patch/.test(cmd)) return patchScripts(cmd).some(scriptMeasures) ? 'regions' : null;
    if (/^\s*pixelriver\b/.test(cmd)) return null;
    return HAND_STATS_RE.test(cmd) && IMAGE_RE.test(cmd) ? 'regions' : null;
  }
  if (tool === 'Write' || tool === 'Edit' || tool === 'MultiEdit') {
    const file = String(input.file_path ?? input.path ?? '');
    const edits = Array.isArray(input.edits) ? input.edits.flatMap((e: unknown) => [field(e, 'new_string'), field(e, 'new_str')]) : [];
    const text = [input.content, input.new_string, input.file_text, input.new_str, ...edits].filter((x) => typeof x === 'string').join('\n');
    return SCRIPT_RE.test(file) && scriptMeasures(text) ? 'regions' : null;
  }
  return null;
}
