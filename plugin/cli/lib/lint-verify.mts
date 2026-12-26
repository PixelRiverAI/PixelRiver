// Wiki lint rules on the measurements and scripts the done audit reads (a lint module: wiki.mts loads it and calls lintRules):
//   - hitch-stale: at Finishing, the newest `pixelriver perf hitch` report (.pixelriver/perf/<ts>/hitch.json) that
//     played the hitch scenarios (a newer --prod run that left them out is passed over, and the message names both) is
//     older than the last change to the game's files (index.html, src/, public/), so its frame times, the critic brief's
//     Hitches line and done-audit check 8 describe an older build. `pixelriver milestone close` refuses the same
//     report; Finishing needs it measured again before the done audit. An error at Finishing; while building,
//     milestone close holds the rule. No report: nothing here (milestone close asks a WebGL game for one).
//   - audit-control-missing (warning, any stage): a click, tap or drag step of a done-audit script
//     (pixelriver/audit/*.json) names a control the game does not show, so the audit fails on the script, not the game:
//     every alternative of its selector names a class, id or attribute nothing in the game's code (src/, index.html)
//     makes, or the touch stick or d-pad when the game declares the touch layout without it (`layout: 'direct'`, the
//     starters' ui/touch.ts: the game takes touches itself; `stick` shows no d-pad, `dpad` no stick). The layout is
//     read from the code with its comments left out (a comment that names a layout declares none). A class, id or
//     attribute value the code builds from a prefix (`slot-${i}`, 'card-' + i) counts as made. The message names the
//     step, the selector, why, and the fix.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { toPosix } from './paths.mts';
import { hitchName, latestHitch, MAX_GAME_ENTRIES, newestGameChange } from './hitch.mts';
import { shortTime } from './evidence.mts';
import { parseStep } from './scenario-spec.mts';
import { stripBom } from './services/ledger.mts';

type Finding = { path: string; line?: number; rule: string; severity: 'error' | 'warning'; message: string };

export function lintRules(ctx: { root?: string; project?: Record<string, unknown> | null; finishing?: boolean }, deps: { latest?: typeof latestHitch; change?: typeof newestGameChange } = {}): Finding[] {
  if (!ctx?.root) return [];
  return [...hitchStale(ctx.root, ctx, deps), ...auditControlFindings(ctx.root)];
}

function hitchStale(root: string, ctx: { project?: Record<string, unknown> | null; finishing?: boolean }, deps: { latest?: typeof latestHitch; change?: typeof newestGameChange }): Finding[] {
  if (!ctx.finishing) return [];
  const report = (deps.latest ?? latestHitch)(root);
  if (!report) return [];
  const change = (deps.change ?? newestGameChange)(root);
  if (!change || change.at <= report.at) return [];
  const partial = change.partial ? ` (read from the first ${MAX_GAME_ENTRIES} files only)` : '';
  return [{
    path: 'tech/verification.md',
    rule: 'hitch-stale',
    severity: 'error',
    message: `${hitchName({ ...report, file: toPosix(report.file) })}, of ${shortTime(report.at)}, is older than the last game change (${change.file}, ${shortTime(change.at)})${partial}: its frame times, the critic brief's Hitches line and done-audit check 8 are of an older build: run pixelriver perf hitch${report.skippedNewer ? ' without --prod' : ''} on the current build before the done audit (--prod times the production build: boot, the title and Play only; hitch scenarios run on the default preview build)`,
  }];
}

// ------------------------------------------------------------------------------------------- audit-control-missing

/** Where the done-audit scripts live, relative to the project. */
export const AUDIT_DIR = 'pixelriver/audit';
/** The game's code a control can come from: markup and scripts (a stylesheet styles a class, it makes no element). */
const CODE_RE = /\.(?:ts|tsx|js|jsx|mjs|mts|vue|svelte|html)$/i;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'playtest', 'vendor', '.git']);
const MAX_CODE_FILES = 800;
const MAX_CODE_BYTES = 1_000_000;
const MAX_AUDIT_FILES = 40;
const MAX_FINDINGS = 12;
/** The touch layouts the starters' ui/touch.ts declares. */
const LAYOUTS = ['stick', 'dpad', 'direct'] as const;
type Layout = (typeof LAYOUTS)[number];
/**
 * A layout the game picks in its code: `layout: 'direct'` (the touch options), createTouchControls('direct', …),
 * touchLayout = 'direct', or a page whose <html> tag carries it. A selector string (`[data-touch-layout="direct"]`)
 * picks nothing.
 */
const LAYOUT_RE = /(?:\blayout\s*:\s*|createTouchControls\(\s*|\btouchLayout\s*=\s*|<html\b[^>]*\bdata-touch-layout\s*=\s*)['"](stick|dpad|direct)['"]/g;
/** The stick and d-pad elements of the earlier starters' ui/touch.ts (a toolkit game marks its own with data-touch). */
const STICK_CLASS = /^touch-(?:zone|stick|knob)$/;
const DPAD_CLASS = /^touch-dpad(?:-|$)/;

/** The game's code as one text (the files under src/ and index.html), or null when it has none. */
export function gameCode(root: string): string | null {
  const parts: string[] = [];
  let files = 0;
  const read = (abs: string) => {
    try {
      const st = lstatSync(abs);
      if (!st.isFile() || st.size > MAX_CODE_BYTES) return;
      parts.push(readFileSync(abs, 'utf8'));
      files += 1;
    } catch {
      // unreadable: left out
    }
  };
  const walk = (dir: string) => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      if (files >= MAX_CODE_FILES) return;
      const abs = path.join(dir, name);
      let st;
      try {
        st = lstatSync(abs);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(name) && !name.startsWith('.')) walk(abs);
      } else if (CODE_RE.test(name)) read(abs);
    }
  };
  read(path.join(root, 'index.html'));
  walk(path.join(root, 'src'));
  return files ? parts.join('\n') : null;
}

/**
 * The code without its comments: block and HTML comments, and a line comment that starts a line or follows a space or
 * a semicolon (so the `//` of a URL stays). Approximate: a comment marker inside a string reads as a comment too.
 */
export function withoutComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/(^|[\s;])\/\/.*$/gm, '$1');
}

/**
 * The touch layout the game's code declares, when it declares exactly one; else null (none, or several to choose
 * from). Comments are left out: the starters' ui/touch.ts names the direct layout in its header whatever the game picks.
 */
export function declaredLayout(code: string): Layout | null {
  const found = new Set<Layout>();
  for (const m of withoutComments(code).matchAll(LAYOUT_RE)) found.add(m[1] as Layout);
  return found.size === 1 ? [...found][0] : null;
}

/** A selector list split at its top-level commas (a comma inside brackets, parentheses or quotes stays). */
export function selectorAlternatives(selector: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of selector) {
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '(') depth += 1;
    else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

type Parts = { classes: string[]; ids: string[]; attrs: Array<{ name: string; value: string | null }> };

/** The classes, ids and attributes one selector alternative names (inside :not(…) and other pseudo-classes left out). */
function selectorParts(alt: string): Parts {
  const attrs: Parts['attrs'] = [];
  const attrRe = /\[\s*([\w-]+)\s*(?:[~|^$*]?=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*(?:[is]\s*)?)?\]/g;
  for (const m of alt.matchAll(attrRe)) attrs.push({ name: m[1].toLowerCase(), value: m[2] ?? m[3] ?? m[4] ?? null });
  // drop attribute groups and pseudo-class arguments before reading classes and ids
  let bare = alt.replace(attrRe, ' ');
  for (let i = 0; i < 4 && /\([^()]*\)/.test(bare); i++) bare = bare.replace(/\([^()]*\)/g, ' ');
  const classes = [...bare.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);
  const ids = [...bare.matchAll(/#(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);
  return { classes, ids, attrs };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The code's dynamic class, id and attribute-value prefixes: `touch-dpad-${action}` and 'touch-dpad-' + action make
 * touch-dpad-<any>, `slot-${i}` a data-slot of slot-<any>.
 */
function dynamicPrefixes(code: string): string[] {
  const out = new Set<string>();
  for (const m of code.matchAll(/([A-Za-z_][\w-]*-)\$\{/g)) out.add(m[1]);
  for (const m of code.matchAll(/['"]([A-Za-z_][\w-]*-)['"]\s*\+/g)) out.add(m[1]);
  return [...out];
}

/** Is this text one the code builds from a dynamic prefix (the prefix and more)? */
const fromPrefix = (text: string, prefixes: string[]) => prefixes.some((p) => text.startsWith(p) && text.length > p.length);

/** Does the code name this class or id (as a whole word, or through a dynamic prefix)? */
const namesWord = (code: string, word: string, prefixes: string[]) => new RegExp(`(?<![\\w-])${escapeRe(word)}(?![\\w-])`).test(code) || fromPrefix(word, prefixes);

/** Does the code set this attribute (as written, or a data- attribute through dataset.camelCase)? */
function namesAttr(code: string, name: string): boolean {
  if (namesWord(code, name, [])) return true;
  if (!name.startsWith('data-')) return /^(?:id|class|type|role|name|href|src|title|value|disabled|hidden|aria-[\w-]+)$/.test(name);
  const camel = name.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  return new RegExp(`\\bdataset\\s*(?:\\.\\s*${escapeRe(camel)}\\b|\\[\\s*['"\`]${escapeRe(camel)}['"\`]\\s*\\])`).test(code);
}

/**
 * Why one selector alternative names a control the game does not show, or null when it may show it: a stick or d-pad
 * the declared layout has none of, a `[data-touch-layout=…]` of another layout, or a class, id or attribute (with its
 * value, written out or built from a dynamic prefix: `slot-${i}` makes data-slot="slot-3") nothing in the code names.
 */
export function missingControl(alt: string, code: string, layout: Layout | null, prefixes = dynamicPrefixes(code)): string | null {
  const p = selectorParts(alt);
  if (layout) {
    if (layout !== 'stick' && p.classes.some((c) => STICK_CLASS.test(c))) return `the game declares the ${layout} touch layout, which has no stick`;
    if (layout !== 'dpad' && p.classes.some((c) => DPAD_CLASS.test(c))) return `the game declares the ${layout} touch layout, which has no d-pad`;
    const other = p.attrs.find((a) => (a.name === 'data-touch-layout' || a.name === 'data-layout') && a.value !== null && (LAYOUTS as readonly string[]).includes(a.value) && a.value !== layout);
    if (other) return `the game declares the ${layout} touch layout, not ${other.value}`;
  }
  const cls = p.classes.find((c) => !namesWord(code, c, prefixes));
  if (cls) return `nothing in src/ or index.html makes the class ${cls}`;
  const id = p.ids.find((x) => !namesWord(code, x, prefixes));
  if (id) return `nothing in src/ or index.html makes the id ${id}`;
  const attr = p.attrs.find((a) => !namesAttr(code, a.name) || (a.value !== null && a.value.trim() !== '' && !code.includes(a.value) && !fromPrefix(a.value, prefixes)));
  if (attr) return `nothing in src/ or index.html sets ${attr.value === null ? `the attribute ${attr.name}` : `${attr.name}="${attr.value}"`}`;
  return null;
}

/** The selectors a parsed step presses or drags: `{ where, selector }` each (a click, a tap, a drag's ends and via points). */
function stepSelectors(step: { kind: string } & Record<string, unknown>): Array<{ where: string; selector: string }> {
  const sel = (v: unknown) => (v !== null && typeof v === 'object' && 'selector' in v && typeof v.selector === 'string' ? v.selector : null);
  const out: Array<{ where: string; selector: string }> = [];
  if ((step.kind === 'click' || step.kind === 'tap') && typeof step.selector === 'string') out.push({ where: step.kind, selector: step.selector });
  if (step.kind === 'drag') {
    for (const end of ['from', 'to'] as const) {
      const s = sel(step[end]);
      if (s) out.push({ where: `drag ${end}`, selector: s });
    }
    if (Array.isArray(step.via)) step.via.forEach((v, i) => {
      const s = sel(v);
      if (s) out.push({ where: `drag via ${i + 1}`, selector: s });
    });
  }
  return out;
}

/** The done-audit scripts: `pixelriver/audit/*.json`, by name (no links). */
function auditScripts(root: string): string[] {
  const dir = path.join(root, ...AUDIT_DIR.split('/'));
  try {
    if (lstatSync(dir).isSymbolicLink()) return [];
    return readdirSync(dir).filter((n) => /\.json$/i.test(n)).sort().slice(0, MAX_AUDIT_FILES);
  } catch {
    return [];
  }
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/**
 * audit-control-missing: each click, tap or drag step of pixelriver/audit/*.json whose selector names, in every
 * alternative, a control the game does not show. Nothing for a game with no code to read. Never throws.
 */
export function auditControlFindings(root: string): Finding[] {
  const files = auditScripts(root);
  if (!files.length) return [];
  const code = gameCode(root);
  if (code === null) return [];
  const layout = declaredLayout(code);
  const prefixes = dynamicPrefixes(code);
  const out: Finding[] = [];
  for (const name of files) {
    const rel = `${AUDIT_DIR}/${name}`;
    let raw: unknown;
    try {
      raw = JSON.parse(stripBom(readFileSync(path.join(root, ...rel.split('/')), 'utf8')));
    } catch {
      continue; // not JSON: the script run says so
    }
    const steps = raw !== null && typeof raw === 'object' && 'steps' in raw && Array.isArray(raw.steps) ? raw.steps : [];
    steps.forEach((s: unknown, i: number) => {
      let step: { kind: string } & Record<string, unknown>;
      try {
        step = parseStep(s, `${rel} step ${i + 1}`);
      } catch {
        return; // a malformed step: the script run refuses it with its own message
      }
      for (const { where, selector } of stepSelectors(step)) {
        const alts = selectorAlternatives(selector);
        const why = alts.map((a) => missingControl(a, code, layout, prefixes));
        if (!alts.length || why.some((w) => w === null)) continue;
        const touch = why.some((w) => w?.includes('touch layout'));
        const fix = touch
          ? `drag or tap on what the ${layout} layout shows instead (${layout === 'direct' ? 'the game itself: "html[data-touch-layout=\\"direct\\"] canvas", or the element the player drags' : `the ${layout === 'stick' ? 'stick zone: ".touch-zone", or "[data-touch=\\"stick\\"]" in a toolkit game' : 'd-pad: ".touch-dpad-right", or "[data-touch=\\"right\\"]" in a toolkit game'}`}), as the toolkit's own script (templates/toolkit/audit/touch.json) does with one selector for every layout`
          : 'point the step at an element the game makes (keep the selectors in step with its UI code), or remove the step';
        out.push({
          path: rel,
          rule: 'audit-control-missing',
          severity: 'warning',
          message: `step ${i + 1} (${where} "${clip(selector, 120)}") names a control the game does not show: ${[...new Set(why)].join('; ')}. The done audit would fail on the script, not the game: ${fix}`,
        });
      }
    });
    if (out.length >= MAX_FINDINGS) break;
  }
  return out.slice(0, MAX_FINDINGS);
}
