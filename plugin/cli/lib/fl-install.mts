// FL Studio's own files, read from the installed copy at run time (PixelRiver ships none of them): the Data folder
// beside the detected program (FL64.exe on Windows), its template project, the render-test project whose channel
// models every channel, and its presets under Patches.
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { FlpError, parseFl } from './flp.mts';
import type { FlFile } from './flp.mts';
import type { FlSources } from './fl-writer.mts';

/** The template project and the channel model, under FL's Data folder. */
export const TEMPLATE_PARTS = Object.freeze(['Templates', 'Minimal', 'Delay and reverb', 'Delay and reverb.flp']);
export const SHAPE_PARTS = Object.freeze(['System', 'Render tests', 'Emphasis.flp']);
/** The preset folders under Data/Patches that hold instruments or effects (others, such as automation clips, do not). */
export const PRESET_ROOTS = Object.freeze([
  { dir: 'Channel presets', kind: 'instrument' as const },
  { dir: 'Packs/Instruments', kind: 'instrument' as const },
  { dir: 'Packs/Drums', kind: 'instrument' as const },
  { dir: 'Plugin presets/Generators', kind: 'instrument' as const },
  { dir: 'Plugin presets/Effects', kind: 'effect' as const },
]);
/**
 * The preset families renders have checked (pitch and level on solo renders with FL Studio 2026); a preset from
 * another family is written the same way, and `pixelriver fl check` tells whether it sounds.
 */
export const VERIFIED_FAMILIES = Object.freeze(['Channel presets/3x Osc', 'Packs/Instruments', 'Plugin presets/Effects/Fruity Reeverb 2']);
/** Folders under Channel presets that hold no instrument. */
const NOT_INSTRUMENTS = Object.freeze(['Channel presets/Automation clips']);
/** Most preset files listed (FL 2026 bundles about 7,000). */
export const MAX_PRESETS = 30_000;

export type PresetKind = 'instrument' | 'effect';
export type PresetEntry = { name: string; family: string; kind: PresetKind; verified: boolean };

const isFile = (p: string) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/**
 * FL's Data folder for the program `pixelriver run --app fl-studio` starts: `<program folder>/Data` on Windows; inside
 * a macOS app bundle `Contents/Resources/FL/Data` (not checked on a Mac). The folder must hold the template project.
 * Throws FlpError `fl-data-missing` naming the folders tried.
 */
export function flDataDir(program: string, { exists = existsSync }: { exists?: (p: string) => boolean } = {}): string {
  const dir = path.dirname(program);
  const tried = [path.join(dir, 'Data'), path.resolve(dir, '..', 'Resources', 'FL', 'Data')];
  for (const d of tried) if (exists(path.join(d, ...TEMPLATE_PARTS))) return d;
  throw new FlpError(`FL Studio's Data folder (with its template ${TEMPLATE_PARTS.join('/')}) is not beside ${program}: looked in ${tried.join(' and ')}`, 'fl-data-missing');
}

/** The family a preset name belongs to: its preset root and the next folder ("Plugin presets/Generators/Sytrus"). */
export function familyOf(name: string): string {
  const root = PRESET_ROOTS.find((r) => name.startsWith(`${r.dir}/`));
  if (!root) return name.split('/').slice(0, 2).join('/');
  const rest = name.slice(root.dir.length + 1).split('/');
  return rest.length > 1 ? `${root.dir}/${rest[0]}` : root.dir;
}

export const kindOf = (name: string): PresetKind | null => {
  if (NOT_INSTRUMENTS.some((d) => name.startsWith(`${d}/`))) return null;
  return PRESET_ROOTS.find((r) => name.startsWith(`${r.dir}/`))?.kind ?? null;
};
export const isVerified = (name: string) => VERIFIED_FAMILIES.some((f) => name === f || name.startsWith(`${f}/`));

/**
 * The file of a preset name ("Channel presets/3x Osc/Square"): under Data/Patches, a .fst of the kind asked for. The
 * name was checked to hold no `..` or root (fl-song.mts); the resolved path is checked again to stay inside Patches.
 */
export function presetFile(data: string, name: string, kind: PresetKind): string {
  const patches = path.join(data, 'Patches');
  const file = path.resolve(patches, ...`${name}.fst`.split('/'));
  const rel = path.relative(patches, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new FlpError(`"${name}" is not a name under FL's Patches folder`, 'fl-preset-missing');
  const has = kindOf(name);
  if (has === null) throw new FlpError(`"${name}" is not in a folder of instrument or effect presets (${PRESET_ROOTS.map((r) => r.dir).join(', ')})`, 'fl-preset-unusable');
  if (has !== kind) throw new FlpError(`"${name}" is ${has === 'effect' ? 'an effect' : 'an instrument'} preset, not ${kind === 'effect' ? 'an effect for a mixer insert' : 'an instrument for a channel'}`, 'fl-preset-unusable');
  if (!isFile(file)) throw new FlpError(`FL Studio has no preset "${name}" (no ${file})`, 'fl-preset-missing');
  return file;
}

/** Every instrument and effect preset under Data/Patches, sorted by name (links are not followed). */
export function listPresets(data: string): { presets: PresetEntry[]; truncated: boolean } {
  const patches = path.join(data, 'Patches');
  const presets: PresetEntry[] = [];
  let truncated = false;
  const walk = (dir: string, rel: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (presets.length >= MAX_PRESETS) {
        truncated = true;
        return;
      }
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else if (e.isFile() && /\.fst$/i.test(e.name)) {
        const name = r.replace(/\.fst$/i, '');
        const kind = kindOf(name);
        if (kind) presets.push({ name, family: familyOf(name), kind, verified: isVerified(name) });
      }
    }
  };
  for (const root of PRESET_ROOTS) {
    const dir = path.join(patches, ...root.dir.split('/'));
    try {
      if (!lstatSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    walk(dir, root.dir);
  }
  presets.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { presets, truncated };
}

/** Read and parse one of FL's files, naming it in any error. */
export function readFl(file: string): FlFile {
  let buf;
  try {
    buf = readFileSync(file);
  } catch (err) {
    throw new FlpError(`cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`, 'fl-data-missing');
  }
  try {
    return parseFl(buf);
  } catch (err) {
    if (err instanceof FlpError) throw new FlpError(`${path.basename(file)}: ${err.message}`, err.code);
    throw err;
  }
}

/** The writer's sources from FL's Data folder: the template, the channel model and a cached preset loader. */
export function flSources(data: string): FlSources {
  const base = readFl(path.join(data, ...TEMPLATE_PARTS));
  const shapeFile = path.join(data, ...SHAPE_PARTS);
  if (!isFile(shapeFile)) throw new FlpError(`FL Studio's render-test project ${SHAPE_PARTS.join('/')} is missing from ${data}: the writer models channels on it`, 'fl-data-missing');
  const shape = readFl(shapeFile);
  const cache = new Map<string, FlFile>();
  const preset = (name: string, kind: PresetKind): FlFile => {
    const key = `${kind}\u0000${name}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const file = presetFile(data, name, kind);
    let parsed;
    try {
      parsed = readFl(file);
    } catch (err) {
      if (err instanceof FlpError && err.code === 'fl-format-newer') throw new FlpError(`the preset "${name}" was ${err.message.replace(/^[^:]*: saved/, 'saved')}`, 'fl-preset-unusable');
      throw err;
    }
    cache.set(key, parsed);
    return parsed;
  };
  return { base, shape, preset };
}
