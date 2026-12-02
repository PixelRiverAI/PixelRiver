// Wiki lint rules for the PixelRiver Editor (a lint module: wiki.mts loads it and calls lintRules). A game with the
// playtest kit is built with the editor from its first playable commit: what the owner tunes is a knob, what is placed
// is an entity type with its menu items, so the playtest window's Tweaks tab and Play | Edit work from M1
// (pixelriver-build references/pixelriver-editor.md). What the game declares is read from src/ (editor-surface.mts).
//   - editor-empty: src/ declares nothing to the editor (no knobs, entity types, readouts or labelled actions): the
//     window's Tweaks tab has nothing in it and Play | Edit does not show;
//   - feel-not-knob: a feel row (design/feel.md, design/controls.md: NAME | value) names a constant src/ defines
//     outside every defineKnobs schema (a JSON schema, a value a file sink kept and a module an unreadable schema
//     comes from count as knobs), so the owner cannot tune it live; a row that says "not a knob: <why>" is answered;
//   - editor-no-types: the content roster lists kinds of things but src/ declares no entity type, so nothing can be
//     picked, moved or added in Edit mode; `entity types: n/a: <why>` on tech/verification.md answers it;
//   - editor-items-missing: an entity type declared with no `items` (what the owner can do to one of them);
//     `items: []` is the answer "nothing".
// From the first milestone on, warnings while building; errors at Finishing (an onboarded game: warnings). A game
// without the kit (Babylon Lite, a non-Vite game: "playtest kit: n/a") has no editor, so none of these apply.
import { addSetPaths, codeConstants, feelRows, keyCandidates, rowNames } from './lint-drift.mts';
import { editorSurface, inKnobSchema } from './editor-surface.mts';
import type { EditorSurface } from './editor-surface.mts';
import { contentRoster, projectHasCode } from './wiki.mts';
import { planOutline } from './progress.mts';
import { count } from './output.mts';
import type { LintContext } from './wiki.mts';

type Finding = { path: string; line?: number; rule: string; severity: 'error' | 'warning' | 'note'; message: string };

/** The pages whose feel tables name the tuning constants (lint-drift's tuning rules read every page; these are its homes). */
export const FEEL_PAGES = Object.freeze(['design/feel.md', 'design/controls.md']);
/** A feel row that is deliberately no knob: "not a knob: <why>" anywhere on its line. */
const NOT_A_KNOB_RE = /\bnot a knob\s*:\s*\S/i;
/** The answer for a game with nothing placed: "entity types: n/a: <why>" on tech/verification.md. */
const TYPES_NA_RE = /\bentity types\s*:\s*n\/a\s*:\s*\S/i;
export const EDITOR_GUIDE = 'pixelriver guide pixelriver-editor';

/** Has the build started: M1 closed, or work done on a later milestone (lint-feel's test)? */
function pastM1(plan: Parameters<typeof planOutline>[0] | null) {
  if (!plan) return false;
  const outline = planOutline(plan);
  const m1 = outline.milestones.find((m) => m.n === 1);
  return Boolean((m1 && m1.open === 0) || outline.milestones.some((m) => m.n >= 2 && m.done > 0));
}

/** The page body's lines (a page as ctx.readPage returns it). */
const linesOf = (page: { body?: string } | null) => String(page?.body ?? '').split('\n');

/** A feel row's value that src/ holds as a plain constant: the page, the row's line, the name and where it is defined. */
export type PlainFeelRow = { page: string; line: number; name: string; at: string };

/**
 * The feel rows (FEEL_PAGES) whose names src/ defines, none of the definitions a knob's (inside a knob schema:
 * editor-surface.mts spans; a value kept in a knob file sink's JSON; in a module an unreadable knob schema comes from:
 * the surface's `opaque`), and no "not a knob: <why>" on the row. A row may name a knob by its full id, its set's name
 * first (`tuning.player.maxSpeed`: lint-drift.mts addSetPaths). `readPage` is lint's (a page with its body and bodyLine).
 */
export function plainFeelRows(root: string, readPage: LintContext['readPage'], s: EditorSurface): PlainFeelRow[] {
  const out: PlainFeelRow[] = [];
  const feel = [];
  for (const rel of FEEL_PAGES) {
    const page = readPage(rel);
    if (!page || page.error || page.frontmatter?.status === 'deprecated') continue;
    const rows = feelRows(page);
    if (rows.length) feel.push({ rel, page, rows });
  }
  if (!feel.length) return out;
  const keys = new Set(feel.flatMap(({ rows }) => rows.flatMap((row) => keyCandidates(row.cell))));
  const consts = codeConstants(root, { keys });
  addSetPaths(consts, feel.flatMap(({ rows }) => rows.flatMap((row) => rowNames(row.cell, consts))), s.knobSets.map((k) => k.name));
  // the kit's own files are never the game's constants (every copy of it)
  const kitDirs = (s.kitDirs.length ? s.kitDirs : [s.kit ?? 'src/playtest']).map((d) => (d === '.' ? '' : `${d}/`));
  const inKit = (file: string) => kitDirs.some((d) => d && file.startsWith(d));
  const opaque = new Set(s.opaque);
  for (const { rel, page, rows } of feel) {
    const body = linesOf(page);
    for (const row of rows) {
      const text = body[row.line - page.bodyLine] ?? '';
      if (NOT_A_KNOB_RE.test(text)) continue;
      for (const name of rowNames(row.cell, consts)) {
        const defs = (consts.get(name) ?? []).filter((d) => !inKit(d.file));
        // a knob: one of its definitions sits inside a defineKnobs schema (its key, or the binding its onChange sets),
        // is the value a file sink kept, or lives in a module an unreadable schema comes from
        if (!defs.length || defs.some((d) => d.saved === true || opaque.has(d.file) || inKnobSchema(s.spans, d.file, d.line))) continue;
        out.push({ page: rel, line: row.line, name, at: `${defs[0].file}:${defs[0].line}` });
      }
    }
  }
  return out;
}

/** feel-not-knob: one finding per page listing its rows whose values are plain constants (plainFeelRows). */
function feelNotKnob(ctx: LintContext, s: EditorSurface, severity: Finding['severity']): Finding[] {
  const out: Finding[] = [];
  const all = plainFeelRows(ctx.root, ctx.readPage, s);
  for (const rel of FEEL_PAGES) {
    const plain = all.filter((p) => p.page === rel);
    if (!plain.length) continue;
    const list = plain.slice(0, 6).map((p) => `${p.name} (${p.at})`).join(', ') + (plain.length > 6 ? `, … ${plain.length - 6} more` : '');
    out.push({
      path: rel,
      line: plain[0].line,
      rule: 'feel-not-knob',
      severity,
      message: `${count(plain.length, 'feel value')} ${plain.length === 1 ? 'is' : 'are'} a plain constant, not a knob: ${list}: the owner cannot tune ${plain.length === 1 ? 'it' : 'them'} in the playtest window's Tune tab. Declare ${plain.length === 1 ? 'it' : 'them'} in defineKnobs (with a file sink and source line) and read the value where it is used, never copied at startup (${EDITOR_GUIDE}, §2); a plain tuning file of constants: pixelriver editor knobs <file> --write turns it into live knobs; a value that must stay a constant: "not a knob: <why>" on its row`,
    });
  }
  return out;
}

/** The rules of this module: see the top of the file. */
export function lintRules(ctx: LintContext): Finding[] {
  if (!ctx?.root || !projectHasCode(ctx.root)) return [];
  const finishing = ctx.finishing === true || ctx.stage === 'finishing';
  const plan = ctx.readPage('plan.md');
  // from the first milestone's close on (or at Finishing): the first playable commit already has the editor surface
  if (!finishing && !pastM1(plan)) return [];
  const s = editorSurface(ctx.root);
  // no kit: no editor (an n/a game); no source file of the game's own beside the kit copy: nothing written yet
  if (!s.kit || !s.files) return [];
  const severity: Finding['severity'] = finishing && ctx.project?.mode !== 'existing' ? 'error' : 'warning';
  const atFinishing = severity === 'error' ? ' (Finishing: required before done)' : '';
  const out: Finding[] = [];
  if (s.empty) {
    out.push({
      path: 'tech/verification.md',
      rule: 'editor-empty',
      severity,
      message: `the game declares nothing to the PixelRiver Editor (src/ declares no knobs, entity types, readouts or labelled actions in defineKnobs, defineEditor or definePlaytest): the playtest window's Tweaks tab has nothing to tune, watch or press and Play | Edit does not show, so the owner can neither tune nor place anything. Declare the feel values as knobs, each placed kind of thing as an entity type with its items, readouts and labelled test actions (${EDITOR_GUIDE}, §1)${atFinishing}`,
    });
  }
  out.push(...feelNotKnob(ctx, s, severity));
  const progression = ctx.readPage('design/progression.md');
  const roster = progression && !progression.error ? contentRoster(String(progression.body ?? '')) : null;
  const verification = ctx.readPage('tech/verification.md');
  const typesNa = TYPES_NA_RE.test(String(verification?.body ?? ''));
  if (!s.empty && roster?.length && !s.types.length && !s.entities && !typesNa) {
    out.push({
      path: 'design/progression.md',
      rule: 'editor-no-types',
      severity,
      message: `the content roster lists ${count(roster.length, 'kind')} (${roster.slice(0, 4).map((r) => r.kind).join(', ')}) but src/ declares no entity type: nothing can be picked, moved, added or given a menu in Edit mode. Declare each placed kind (enemies, crates, pickups, platforms) in defineEditor({ view, types, entities }) with its items (${EDITOR_GUIDE}, §5 and §8); a game with nothing placed: "entity types: n/a: <why>" on tech/verification.md${atFinishing}`,
    });
  }
  const bare = s.types.filter((ty) => !ty.hasItems && ty.name !== '…');
  if (bare.length) {
    const list = bare.slice(0, 6).map((ty) => `${ty.name} (${ty.file}:${ty.line})`).join(', ') + (bare.length > 6 ? `, … ${bare.length - 6} more` : '');
    out.push({
      path: 'tech/verification.md',
      rule: 'editor-items-missing',
      severity,
      message: `${count(bare.length, 'entity type')} ${bare.length === 1 ? 'has' : 'have'} no items: ${list}: give each the verbs the owner would use on one of them (at most six: "Collect", "Wake", "Open"), declared in the edit that adds the type; a type the owner would do nothing to says so with items: [] (${EDITOR_GUIDE}, §8)${atFinishing}`,
    });
  }
  return out;
}
