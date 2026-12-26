// `pixelriver editor [status]`: what the game declares to the PixelRiver Editor (the playtest window's Tweaks tab: Tune,
// Scene, Live, Panels, and Play | Edit), read from src/ (editor-surface.mts): each knob set, each entity type with its
// items, readouts, actions, panels, what ships and what is built at run time; the feel values still plain constants
// (lint-editor.mts plainFeelRows); and the next step when something is missing.
// `pixelriver editor knobs <file> [--write] [--name <set>] [--saved <path>]`: turn a tuning module of plain constants
// into live knobs (editor-knobs.mts), a dry run unless --write.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { editorSurface, surfaceText } from '../editor-surface.mts';
import type { EditorSurface } from '../editor-surface.mts';
import { applyEditorKnobs, formatEditorKnobs, planEditorKnobs, tuningModules } from '../editor-knobs.mts';
import { BABYLON_LITE_NA, KIT_NA_BABYLON, installedKit, isBabylonLiteGame, kitAddCommand } from '../kit.mts';
import { EDITOR_GUIDE, plainFeelRows } from '../lint-editor.mts';
import type { PlainFeelRow } from '../lint-editor.mts';
import { CliError, count, usage } from '../output.mts';
import { findProjectRoot, readProject } from '../project.mts';
import { lintContext, wikiRootFor } from '../wiki.mts';
import type { CommandContext } from './index.mts';

/** The answer on tech/verification.md for a game with nothing placed (lint-editor.mts reads the same words). */
const TYPES_NA_RE = /\bentity types\s*:\s*n\/a\s*:\s*\S/i;

/** The surface without its line spans (a Map, which JSON drops): what --json prints. */
export type SurfaceJson = Omit<EditorSurface, 'spans'>;

/** What `pixelriver editor` reports. `na`: why the game has no editor (a Babylon Lite game, no kit copy), else null. */
export type EditorStatus = {
  root: string;
  kit: string | null;
  engine: string | null;
  na: 'babylon-lite' | 'no-kit' | null;
  surface: SurfaceJson | null;
  summary: string;
  plainFeel: PlainFeelRow[];
  /**
   * Modules of plain constants pixelriver editor knobs would convert, each holding a feel value a feel row names (a
   * module of literals no row names, such as menu input timings, is no tuning module).
   */
  modules: Array<{ file: string; constants: number }>;
  typesNa: boolean;
  next: string[];
};

/** The wiki's lint context, or null when the game has no readable wiki (no feel rows to read then). */
function wikiContext(root: string) {
  let project = null;
  try {
    project = readProject(root);
  } catch {
    // no project file (or an unreadable one): the default wiki folder
  }
  let wikiDir;
  try {
    wikiDir = wikiRootFor(root, project);
  } catch {
    return null;
  }
  if (!existsSync(wikiDir)) return null;
  return lintContext(wikiDir, { root, project });
}

/** The next steps for a surface: the minimum the build owes first, then what is missing. */
function nextSteps(s: EditorSurface, plain: PlainFeelRow[], modules: Array<{ file: string; constants: number }>, typesNa: boolean) {
  const next: string[] = [];
  if (s.empty) next.push(`declare the editor surface (the minimum from the first playable commit): the feel values as knobs in defineKnobs (read where they are used, a file sink and saved), each kind of thing the game places as an entity type with its items, numbers worth watching as readouts, and a label and group on the test actions scenarios use (${EDITOR_GUIDE}, §1)`);
  const byFile = new Map<string, PlainFeelRow[]>();
  for (const p of plain) {
    const file = p.at.replace(/:\d+$/, '');
    byFile.set(file, [...(byFile.get(file) ?? []), p]);
  }
  const convertible = new Set(modules.map((m) => m.file));
  for (const [file, rows] of [...byFile].slice(0, 3)) {
    const names = rows.slice(0, 4).map((r) => r.name).join(', ') + (rows.length > 4 ? ', …' : '');
    next.push(convertible.has(file)
      ? `pixelriver editor knobs ${file} turns its plain constants (${names}) into live knobs: a dry run first, --write applies it`
      : `declare ${names} (${file}) in defineKnobs and read ${rows.length === 1 ? 'it' : 'them'} where used, never copied at startup (${EDITOR_GUIDE}, §2)`);
  }
  if (byFile.size > 3) next.push(`… and the feel values of ${count(byFile.size - 3, 'more file')}`);
  if (plain.length) next.push('a feel value that must stay a constant: "not a knob: <why>" on its feel row');
  // no feel row names a plain constant: which constants set the feel is the design's call, never the module with most
  if (!plain.length && !s.knobs) next.push(`the feel values: list them in design/feel.md ## Tuning (a row each, naming the constant that holds it) and declare them as knobs in defineKnobs, read where they are used (${EDITOR_GUIDE}, §2); a module of them that is still plain constants is then named here, and pixelriver editor knobs <file> converts it`);
  if (s.empty) return next;
  const bare = s.types.filter((t) => !t.hasItems && t.name !== '…');
  if (bare.length) next.push(`give ${bare.slice(0, 4).map((t) => t.name).join(', ')}${bare.length > 4 ? ', …' : ''} ${bare.length === 1 ? 'its' : 'their'} items (the verbs the owner would use on one, at most six), or items: [] when there is nothing to do (${EDITOR_GUIDE}, §8)`);
  if (!s.types.length && !s.entities && !typesNa) next.push(`each kind of thing the game places (enemies, crates, pickups, platforms): an entity type in defineEditor({ view, types, entities }) with its items, so Edit mode can pick, move and add it (${EDITOR_GUIDE}, §5 and §8); a game with nothing placed: "entity types: n/a: <why>" on tech/verification.md`);
  if (s.types.length && !s.entities) next.push(`declare entities (list, get, set) beside the types, so Play | Edit can pick and move what is on the stage (${EDITOR_GUIDE}, §5)`);
  if (!s.readouts) next.push(`a readout for each number worth watching (speed, enemies alive, the score), graph: true for a trend (${EDITOR_GUIDE}, §5)`);
  if (!s.actions) next.push(`a label and group on the definePlaytest actions scenarios use, so they are Live buttons (${EDITOR_GUIDE}, §1)`);
  if (!next.length) next.push(`nothing missing: the owner tunes and places in pixelriver play (Tweaks: Tune, Scene, Live, Panels; Play | Edit), and scenarios drive it with editor steps ({"editor": {"knob": "<set>.<path>", "value": <v>}})`);
  return next;
}

/** What the game at `root` declares to the editor, with what is missing and the next steps. */
export function editorStatus(root: string): EditorStatus {
  const kit = installedKit(root);
  if (!kit) {
    const babylon = isBabylonLiteGame(root);
    return {
      root, kit: null, engine: null, na: babylon ? 'babylon-lite' : 'no-kit', surface: null, plainFeel: [], modules: [], typesNa: false,
      summary: babylon ? `n/a: ${KIT_NA_BABYLON}` : 'no playtest kit',
      next: babylon ? [] : [`${kitAddCommand(null)} (a Vite game), then declare the editor surface (${EDITOR_GUIDE}, §1); a game without Vite writes "playtest kit: n/a: <reason>" in pixelriver/wiki/tech/verification.md and has no editor`],
    };
  }
  const s = editorSurface(root);
  const ctx = wikiContext(root);
  const plain = ctx ? plainFeelRows(root, ctx.readPage, s) : [];
  const typesNa = TYPES_NA_RE.test(String(ctx?.readPage('tech/verification.md')?.body ?? ''));
  const modules = plain.length ? tuningModules(root, s.kitDirs, 1).filter((m) => plain.some((p) => p.at.startsWith(`${m.file}:`))) : [];
  const { spans: _spans, ...surface } = s;
  return { root, kit: kit.dir, engine: kit.engine, na: null, surface, summary: surfaceText(s), plainFeel: plain, modules, typesNa, next: nextSteps(s, plain, modules, typesNa) };
}

/** The status as text: the one line, then each part with where it is declared, then the next steps. */
export function formatEditorStatus(r: EditorStatus) {
  const lines = [`PixelRiver Editor: ${r.summary}`];
  if (r.na === 'babylon-lite') {
    lines.push(`This is a Babylon Lite game: the editor lives in the playtest kit, which has no Babylon Lite binding yet, so the game has no editor and no editor check applies (${KIT_NA_BABYLON} in pixelriver/wiki/tech/verification.md).`);
    lines.push(BABYLON_LITE_NA);
    return lines.join('\n');
  }
  const s = r.surface;
  if (!s) {
    lines.push('The editor (the playtest window\'s Tweaks tab and Play | Edit) lives in the playtest kit, and this game has no kit copy.');
  } else {
    lines.push(`kit: ${r.kit} (${r.engine}); src/ read: ${count(s.files, 'file')}`);
    if (s.empty) lines.push('The playtest window shows an empty Tweaks tab and no Play | Edit: the owner can neither tune nor place anything.');
    if (s.knobSets.length) {
      lines.push(`knob sets (${s.knobSets.length}):`);
      for (const k of s.knobSets) lines.push(`  ${k.name}: ${k.dynamic ? 'built at run time' : count(k.knobs, 'knob')}${k.ship ? `, ${k.ship} ship` : ''} (${k.file}:${k.line})`);
    }
    if (s.types.length) {
      lines.push(`entity types (${s.types.length}):`);
      for (const t of s.types) lines.push(`  ${t.name}: ${t.name === '…' ? 'built at run time' : t.hasItems ? count(t.items, 'item') : 'no items'}${t.ship ? ', ships' : ''} (${t.file}:${t.line})`);
    }
    if (!s.empty) {
      lines.push(`on the stage: ${s.entities ? `entities declared${s.view ? ', view declared' : ', no view'}` : 'no entities (nothing to pick or move: no Play | Edit)'}`);
      lines.push(`readouts: ${s.readouts}; actions: ${s.actions} (the Live tab's buttons: defineEditor actions and labelled definePlaytest actions); panels: ${s.panels}`);
      lines.push(`ships: ${s.ships ? 'yes (ship: true or shipEditor())' : 'nothing (everything is dev-only)'}`);
    }
    if (s.dynamic.length) lines.push(`built at run time (counted as one each; window.__playtest.editor.describe() lists what a running game declares): ${s.dynamic.slice(0, 6).join(', ')}${s.dynamic.length > 6 ? ', …' : ''}`);
    if (r.plainFeel.length) {
      lines.push(`feel values that are plain constants, not knobs (${r.plainFeel.length}):`);
      for (const p of r.plainFeel.slice(0, 12)) lines.push(`  ${p.page}:${p.line} ${p.name} (${p.at})`);
      if (r.plainFeel.length > 12) lines.push(`  … ${r.plainFeel.length - 12} more`);
    }
    if (r.typesNa) lines.push('entity types: n/a (tech/verification.md says why)');
  }
  if (r.next.length) {
    lines.push('', 'next:');
    r.next.forEach((n, i) => lines.push(`  ${i + 1}. ${n}`));
  }
  return lines.join('\n');
}

/** `pixelriver editor knobs <file> [--write] [--name <set>] [--saved <path>]`. */
function knobs({ argv, flags, cwd }: CommandContext) {
  const [, file, ...extra] = argv;
  if (!file) usage('pixelriver editor knobs needs the tuning module: pixelriver editor knobs <file> [--write] [--name <set>] [--saved <path>]');
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')}`);
  for (const k of ['name', 'saved']) if (flags[k] === true) usage(`--${k} needs a value`);
  const plan = planEditorKnobs(cwd, file, {
    ...(typeof flags.name === 'string' ? { name: flags.name } : {}),
    ...(typeof flags.saved === 'string' ? { saved: flags.saved } : {}),
  });
  const done = flags.write === true ? applyEditorKnobs(plan) : plan;
  // the module's whole new text stays out of the JSON: the preview and the written file show it
  const { text: _text, ...data } = done;
  return { data, text: formatEditorKnobs(done) };
}

/** @param ctx */
export async function run(ctx: CommandContext) {
  const [sub, ...extra] = ctx.argv;
  if (sub === 'open') {
    if (extra.length !== 1) usage('pixelriver editor open <file.river|file.river.json>');
    if (/\.river$/i.test(extra[0])) {
      const { RiverSession } = await import('../river-editor.mts');
      const { openRiver } = await import('../river-browser.mts');
      const value = (key: string) => typeof ctx.flags[key] === 'string' ? ctx.flags[key] : undefined;
      const path = (key: string) => {
        const arg = value(key);
        return arg && resolve(ctx.cwd, arg);
      };
      try {
        const session = new RiverSession(resolve(ctx.cwd, extra[0]), {
          cwd: ctx.cwd, own: ctx.flags.own === true, feed: path('feed'), url: value('url'),
          assets: path('assets'), assetsUrl: value('assets-url'), out: path('out'),
        });
        await openRiver(session);
        return { data: { id: session.base.release.id, editable: session.editable },
          text: 'Opened the offline release editor. Close its window to end the session.' };
      } catch (error) {
        if (!(error instanceof Error) || error instanceof CliError) throw error;
        throw new CliError(error.message, 1, { error: { code: 'release-open-failed' } });
      }
    }
    if (['own', 'feed', 'url', 'assets', 'assets-url', 'out'].some(k => ctx.flags[k] !== undefined))
      usage('Release options require a .river file.');
    const { serveStudio } = await import('../studio-transfer.mts');
    const { url } = await serveStudio(resolve(ctx.cwd,extra[0]));
    return { data:{url}, text:'Open Studio in your browser at ' + url + '\nPress Ctrl+C here to close the private preview.' };
  }
  if (sub === 'knobs') return knobs(ctx);
  if (sub !== undefined && sub !== 'status') usage(`pixelriver editor has the forms: editor [status], editor knobs <file> (got "${sub}")`);
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')}`);
  const r = editorStatus(findProjectRoot(ctx.cwd));
  return { data: r, text: formatEditorStatus(r) };
}
