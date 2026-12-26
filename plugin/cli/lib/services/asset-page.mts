// The wiki asset page of a decided bake-off: `pixelriver/wiki/assets/<aspect>.md`. A decision says which source won; the
// asset page is what the game ships from it (files, source, prompt from the provenance records, license from the card)
// plus an Integration section the agent fills from the running game. `pixelriver wiki lint` requires one per
// `pixelriver/project.json aspects` entry (asset-page-missing; an error at Finishing), so a decided bake-off writes it.
//
// The facts sit in a managed block between two comment markers. A new decision for the aspect rewrites that block
// only: everything outside it (the Integration section, the agent's notes) is kept.
import { existsSync, lstatSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { localDate } from '../dates.mts';
import { styled, textStyle } from '../eol.mts';
import { parseFrontmatter, stringifyFrontmatter } from '../frontmatter.mts';
import { field, isRecord } from '../guards.mts';
import { foldCase } from '../paths.mts';
import type * as Receipts from '../recipes/receipts.mts';
import { workWords } from '../recipes/outside-work.mts';
import type * as Shipped from '../recipes/shipped.mts';
import type { ShippedMatch, ShippedRow } from '../recipes/shipped.mts';
import { ASSET_DIR, managedSpansOf, newPage, prettify } from '../wiki.mts';
import { projectPaths } from './home.mts';
import { MAX_DERIVED_CHAIN, SHIPPED_SOURCE_DIRS, isUnderDirs, promptFields, readAllAssetMeta, symlinkInChain } from './provenance.mts';
import type { PromptField } from './provenance.mts';
import type { Candidate, Live } from './bakeoff.mts';

export const ASSET_BLOCK_START = '<!-- pixelriver:bakeoff:start -->';
export const ASSET_BLOCK_END = '<!-- pixelriver:bakeoff:end -->';
/** `generated.by` of the pages a bake-off writes (its decision page and the asset page it makes). */
export const BAKEOFF_GENERATED_BY = 'pixelriver bakeoff';
/** Who decided, in a few words for a description or a log line: the person is always `the user`. */
export const whoDecided = (by: unknown) => (by === 'human' || String(by).startsWith('both:') ? 'the user' : by === 'agent:decide' ? 'the agent' : `the agent judge ${String(by).slice('agent:'.length)}`);
export const INTEGRATION_TODO =
  'TODO(pixelriver): where the game uses it (file and function), in-game scale, anchor and facing, post-processing (trim, downscale, palette snap, format), and the screenshot that shows it in the running game; then set status: stable.';

const INVISIBLE_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** One line of untrusted text, clipped. */
const line = (v: unknown, max = 300) => String(v ?? '').replace(INVISIBLE_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** Untrusted text as markdown that cannot open a link, an HTML tag or a template marker. */
const md = (v: unknown, max = 300) => line(v, max).replace(/<!--/g, '<!- -').replace(/\{\{/g, '{ {').replace(/TODO\(pixelriver\)/gi, 'TODO (pixelriver)').replace(/[\\`*_[\]<>|]/g, (c) => `\\${c}`);
/** A note that opens a list item: its first letter in upper case, like the items around it. */
const sentence = (text: string) => text.replace(/^[a-z]/, (c) => c.toUpperCase());
/** A path shown in inline code: no backticks or line breaks. */
const code = (v: unknown) => `\`${line(v, 240).replace(/`/g, "'").replace(/<!--/g, '<!- -')}\``;
const kb = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : null);

/**
 * The main prompt a provenance record holds: `pixelriver image` summaries, a JSON body, form fields, or the request that
 * created the task a download came from (provenance.mts promptFields). The whole text the record keeps.
 */
export function promptOf(record: unknown) {
  return promptFields(field(field(record, 'request'), 'summary')).find((f) => f.name === 'prompt')?.text ?? null;
}

/** The recipe a record holds for a file made in code, by hand or downloaded (`pixelriver provenance add --how`). */
function recipeOf(record: unknown) {
  const how = field(field(field(record, 'request'), 'summary'), 'how');
  return typeof how === 'string' && how.trim() ? how : null;
}

/**
 * A prompt as a fenced block (four backticks, indented under its list item): control characters become spaces, a
 * run of three or more backticks becomes `'''` (so the text cannot close the fence) and `<!--` becomes `<!- -` (so it
 * cannot open a comment or a managed-block marker). The whole text: the record already caps it at 64 KiB.
 */
function promptBlock(prompt: unknown) {
  const text = String(prompt).replace(/\r\n?/g, '\n').replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : ' ')).replace(/`{3,}/g, "'''").replace(/<!--/g, '<!- -').trim();
  return ['  ````text', ...text.split('\n').map((l) => `  ${l}`), '  ````'];
}

/** The lines of one prompt field: its fenced block, then a note when the record kept only the start of it. */
function fieldLines(field: Pick<PromptField, 'text' | 'truncated' | 'bytes'>) {
  const L = promptBlock(field.text);
  if (field.truncated) L.push(`  (the provenance record keeps the first 64 KiB of this text, which is ${typeof field.bytes === 'number' ? `${field.bytes} bytes` : 'longer'})`);
  return L;
}

/** Most files one managed block lists (the rest are counted). */
const MAX_LISTED = 200;
/** A file under the folders a game ships its source assets from (provenance.mts SHIPPED_SOURCE_DIRS; dist/ is build output). */
const isShippedSource = (asset: string) => isUnderDirs(asset, SHIPPED_SOURCE_DIRS);

/**
 * Shipped files (under public/ or src/assets/, still in the project) whose record is one of `files` or was derived
 * from one of them (its `derivedFrom` chain): `[{ asset, from, processing }]`, in path order.
 * @param records asset → record
 */
export function shippedFrom(root: string, records: Map<string, Record<string, any>>, files: string[]) {
  const want = new Set(files);
  const out = [];
  for (const [asset, rec] of records) {
    if (!isShippedSource(asset) || asset.split('/').includes('..') || !existsSync(path.join(root, ...asset.split('/')))) continue;
    if (want.has(asset)) {
      out.push({ asset, from: null, processing: null });
      continue;
    }
    for (let d = rec?.derivedFrom, n = 0; isRecord(d) && n < MAX_DERIVED_CHAIN; d = d.derivedFrom, n++) {
      if (want.has(String(d.asset))) {
        out.push({ asset, from: String(d.asset), processing: typeof rec.derivedFrom?.processing === 'string' ? rec.derivedFrom.processing : null });
        break;
      }
    }
  }
  return out.sort((a, b) => (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0));
}

/** The managed block for the winner. */
function assetBlock({ root, b, cand, explainText, decisionRel, date, records, shipped: lookup }: { root: string; b: Parameters<typeof writeAssetPage>[0]['b']; cand: Candidate; explainText: string; decisionRel: string | null; date: string; records: ReturnType<typeof assetRecordMap>; shipped: ShippedLookup }) {
  const L = [ASSET_BLOCK_START, '## Bake-off winner', ''];
  const decided = decisionRel ? ` (see [the decision](/${decisionRel}))` : '';
  L.push(`Recorded by \`pixelriver bakeoff\` on ${date}: decided by ${md(explainText, 200)}${decided}. This block is rewritten when a later bake-off for **${md(b.data.aspect, 64)}** is decided; keep your own notes outside it.`, '');
  // a recipe run's win: what made it is the capability that made its first result (agent work: its code-drawn one), not
  // the candidate's kind
  const run = cand.run ?? null;
  const madeBy = run ? (run.results[0]?.capability ?? run.licenses.find((u) => u.provider === 'agent' && u.capability !== null)?.capability ?? cand.kind) : cand.kind;
  L.push(`- Source: ${code(cand.source)} (${md(cand.provider ?? 'unknown', 64)}${madeBy ? `, ${md(madeBy, 80)}` : ''}), candidate ${md(cand.label, 40)}`);
  // a recipe run's win: the recipe, revision, preset and variants it ran, and the run
  if (run) {
    const variants = Object.keys(run.variants).sort().map((step) => `${step}=${run.variants[step]}`);
    L.push(`- Recipe: ${md(run.recipe.id, 64)} revision ${run.recipe.revision} (${md(run.recipe.source, 20)}), ${run.preset !== null ? `preset ${md(run.preset, 64)}` : 'no preset'}${variants.length ? `, variants ${md(variants.join(' '), 200)}` : ''}; run ${code(run.id)}`);
  }
  L.push(`- Brief: ${md(b.data.brief, 500)}`);
  L.push(`- Bake-off files (local, not committed): ${code(b.rel)}`, '');
  // what the winning run shipped, as the listing of shipped files has it now (`pixelriver wiki sync` rewrites this block)
  const rows = (): ShippedRow[] => {
    try {
      return [...lookup().values()];
    } catch {
      return []; // receipts that do not read: the block says what the candidate holds, as before the ship
    }
  };
  // a file is listed where it is still what the run shipped and its record names the run (a moved file keeps it; a copy
  // made with provenance derive, a file edited or replaced since, is not the run's)
  const byRun = run ? rows().filter((r) => r.run === run.id && r.match === 'result' && r.shipped !== null && records.get(r.path)?.receipt?.run === run.id).sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0)) : [];
  // what is left to ship, from the run's own log: a result it shipped stays shipped when its file was replaced since
  const logged = run ? loggedResults(root, run.id) : new Set<string>();
  const unshipped = run ? run.results.filter((r) => !logged.has(r.name) && !byRun.some((x) => x.shipped?.result === r.name)) : [];
  L.push('### Files', '', run
    ? `The winning run's takes as they were added.${unshipped.length ? ` To ship them: ${code(`pixelriver recipe advance ${run.id}`)} (with \`--out <result>=<path>\` for a result with no path yet); its receipt records each shipped file.` : byRun.length ? ' The run shipped them as listed below.' : ''}`
    : 'The winning candidate as it was added. To ship it, move or convert it to its shipped path and record the step with `pixelriver provenance derive`; `pixelriver wiki sync` then lists the shipped path here.', '');
  for (const f of cand.files ?? []) {
    const from = typeof f.from === 'string' ? f.from : null;
    const there = from && !from.split('/').includes('..') ? existsSync(path.join(root, ...from.split('/'))) : false;
    const size = kb(f.bytes);
    L.push(`- ${from ? code(from) : '(unknown path)'}${size ? ` (${size})` : ''}${there ? '' : ' (not in the project now)'}`);
  }
  const shipped = shippedFrom(root, records, (cand.files ?? []).map((f) => f.from).filter((f) => typeof f === 'string'));
  if (shipped.length) {
    L.push('', 'Shipped as (from the provenance records):', '');
    for (const s of shipped.slice(0, MAX_LISTED)) L.push(`- ${code(s.asset)}${s.processing ? `: ${md(s.processing, 200)}` : ''}${s.from && s.from !== s.asset ? ` (from ${code(s.from)})` : ''}`);
    if (shipped.length > MAX_LISTED) L.push(`- … ${shipped.length - MAX_LISTED} more`);
  }
  if (byRun.length) {
    L.push('', 'Shipped by the run (its receipt):', '');
    for (const r of byRun.slice(0, MAX_LISTED)) L.push(`- ${code(r.path)}: result ${md(r.shipped?.result, 64)}${r.shipped?.part ? `, part ${md(r.shipped.part, 64)}` : ''}`);
    if (byRun.length > MAX_LISTED) L.push(`- … ${byRun.length - MAX_LISTED} more`);
  }
  L.push('', '### Prompt or recipe', '');
  let any = false;
  for (const f of cand.files ?? []) {
    const rec = typeof f.from === 'string' ? records.get(f.from) : null;
    if (!rec) continue;
    any = true;
    // the prompt text itself (never only a link to the record or to a git-ignored draft): the main prompt first, then
    // the other prompt fields (texture_prompt, negative_prompt, …), each with the task it came from when that is another
    const fields = promptFields(rec.request?.summary);
    const recipe = fields.length ? null : recipeOf(rec);
    const taskId = typeof rec.taskId === 'string' && rec.taskId ? rec.taskId : null;
    const label = (field: PromptField) => `${md(field.name, 64)}${field.task && field.task !== taskId ? ` (task ${code(field.task)})` : ''}:`;
    const head = `- ${code(f.from)}: ${md(rec.provider ?? 'unknown', 64)}${rec.model ? `, model ${code(rec.model)}` : ''}${rec.capability ? `, ${md(rec.capability, 80)}` : ''}${taskId ? `, task ${code(taskId)}` : ''}`;
    if (fields.length) {
      L.push(`${head}; ${label(fields[0])}`, ...fieldLines(fields[0]));
      for (const field of fields.slice(1)) L.push(`  ${label(field)}`, ...fieldLines(field));
    } else {
      L.push(`${head}${recipe ? '; how it was made:' : '; the record holds no prompt or recipe'}`);
      if (recipe) L.push(...promptBlock(recipe));
    }
  }
  if (!any && run) {
    L.push(`- Made by recipe ${md(run.recipe.id, 64)} revision ${run.recipe.revision}, run ${code(run.id)}: its receipt holds each step's prompt, provider and license (${code(`pixelriver receipt show ${run.id}`)}).`);
  } else if (!any) {
    L.push(String(cand.source).startsWith('agent.')
      ? '- Made in code (no provenance record): name the file and function that draws it, with its parameters, so it can be made again.'
      : '- No provenance record for these files: write the prompt or the recipe here so the asset can be made again.');
  }
  L.push('', '### License', '');
  // the bold lead-in flags a winner that is not clear, unless its note as shown (cut to its length) says so in its own words
  const note = md(cand.licenseNote ?? 'no license note on the card', 600);
  const flagged = !cand.commercialClear && !/not cleared for commercial/i.test(note);
  L.push(`- ${flagged ? '**Not commercial-clear on the current plan:** ' : ''}${sentence(note)}`);
  const recLicenses = [...new Set((cand.files ?? []).map((f) => records.get(f.from)?.license).filter(isRecord).map((l) => `${l.commercial === true ? 'commercial use: yes' : l.commercial === false ? 'commercial use: NO' : 'commercial use: conditional or unknown'}${l.summary ? `; ${line(l.summary, 200)}` : ''}${Array.isArray(l.obligations) && l.obligations.length ? `; credit: ${l.obligations.map((o) => line(o, 120)).join('; ')}` : ''}`))];
  for (const l of recLicenses) L.push(`- Provenance record: ${md(l, 500)}`);
  L.push('- `pixelriver services licenses` checks every shipped file against its record.');
  L.push(ASSET_BLOCK_END);
  return L.join('\n');
}

/** The results a recipe run's log says it shipped (their main files); none when the run cannot be read. */
function loggedResults(root: string, id: string): Set<string> {
  try {
    const { readRun }: typeof Receipts = createRequire(import.meta.url)('../recipes/receipts.mts');
    return new Set((readRun(root, id)?.events ?? []).flatMap((e) => (e.type === 'shipped' && e.part === undefined && typeof e.result === 'string' ? [e.result] : [])));
  } catch {
    return new Set(); // receipts that do not read: the block says what the candidate holds, as before the ship
  }
}

/**
 * Create or update `assets/<aspect>.md` for a bake-off's winner. A new page gets the managed block, an Integration
 * section with a TODO(pixelriver) line and status draft; an existing page gets its block replaced (or inserted before its
 * first `##` section when it has none) and, when the block changed, status draft again, so the Integration is checked
 * for the new winner. With `refresh` (`pixelriver wiki sync`, a new provenance record) the status is kept unless the block's
 * Source line changed. Returns `{ rel, file, created, changed }` (`rel` bundle-relative).
 *   `date` is the decision's day the block names (default `now`); `via` is accepted and not written (the decision
 *   page says how the pick was recorded)
 */
export function writeAssetPage({ root, wikiRoot, b, label, decidedBy, explainText, decisionRel = null, now = new Date(), date = now, refresh = false, env = process.env, shipped = shippedLookup(root, env) }: {
    root: string; wikiRoot: string; b: Pick<Live, 'rel' | 'data'>; label: string; decidedBy: string;
    explainText: string; via: string; decisionRel?: string | null; now?: Date; date?: Date; refresh?: boolean;
    env?: Readonly<Record<string, string | undefined>>; shipped?: ShippedLookup;
  }) {
  const aspect = b.data.aspect;
  const cand = b.data.candidates.find((c) => c.label === label);
  if (!cand) throw new Error(`no candidate "${line(label, 40)}"`);
  const rel = `${ASSET_DIR}/${aspect}.md`;
  const file = path.join(wikiRoot, ...rel.split('/'));
  const records = assetRecordMap(root);
  const block = assetBlock({ root, b, cand, explainText, decisionRel, date: localDate(date), records, shipped });
  // nothing is written through a link (a cloned repo could plant assets/ or the page as one, even a dangling one)
  const link = symlinkInChain(wikiRoot, rel.split('/'));
  if (link) throw new Error(`${link} is a symbolic link or junction, so the asset page was not written through it`);
  if (!existsSync(file)) {
    const title = prettify(aspect);
    const body = [
      `# ${title}`,
      '',
      `Part of the [game wiki](/game.md). The asset family chosen for **${md(aspect, 64)}** in a bake-off.`,
      '',
      block,
      '',
      '## Integration',
      '',
      INTEGRATION_TODO,
      '',
      '## Open questions',
      '',
      'None.',
      '',
    ].join('\n');
    newPage(wikiRoot, rel, { type: 'Asset', title, description: `${aspect}: ${line(cand.source, 80)} (bake-off winner, decided by ${line(whoDecided(decidedBy), 80)})`, tags: ['asset', 'bake-off'], status: 'draft', extra: { aspect }, body, now });
    // the page names the command that keeps it (a later decision rewrites its block), not the CLI version
    const made = parseFrontmatter(readFileSync(file, 'utf8'));
    writeFileSync(file, stringifyFrontmatter({ ...made.data, generated: { ...(isRecord(made.data.generated) ? made.data.generated : {}), by: BAKEOFF_GENERATED_BY } }, made.body));
    return { rel, file, created: true, changed: true };
  }
  if (lstatSync(file).isSymbolicLink() || !statSync(file).isFile()) throw new Error(`${rel} is a link or not a file, so it was not changed`);
  const raw = readFileSync(file, 'utf8');
  const parsed = parseFrontmatter(raw);
  if (parsed.error) throw new Error(`${rel} has frontmatter that does not parse (${parsed.error.message}), so it was not changed`);
  let body = parsed.body;
  const at = body.indexOf(ASSET_BLOCK_START);
  const to = body.indexOf(ASSET_BLOCK_END);
  const sourceLine = (text: string) => /^- Source: .*$/m.exec(text)?.[0] ?? null;
  const sameWinner = at >= 0 && to > at && sourceLine(body.slice(at, to)) === sourceLine(block);
  body = putBlock(body, ASSET_BLOCK_START, ASSET_BLOCK_END, block);
  if (!/^##\s+Integration\b/im.test(body)) body = `${body.replace(/\s*$/, '')}\n\n## Integration\n\n${INTEGRATION_TODO}\n`;
  const changed = body !== parsed.body;
  const data = { ...parsed.data };
  if (!data.aspect && !data.aspects) data.aspect = aspect;
  // a new winner needs its Integration checked again; a refresh of the same winner's facts does not
  if (changed && !(refresh && sameWinner)) data.status = 'draft';
  if (!changed && JSON.stringify(data) === JSON.stringify(parsed.data)) return { rel, file, created: false, changed: false };
  writeFileSync(file, keepEndings(raw, stringifyFrontmatter(data, body)));
  return { rel, file, created: false, changed };
}

/** `text` in the style of `raw` (eol.mts: its majority line ending and BOM; a page checked out with CRLF stays CRLF). */
const keepEndings = (raw: string, text: string) => styled(text, textStyle(raw));

/**
 * `body` with the managed block between `start` and `end` replaced by `block`; with no such block, `block` goes before
 * the first `##` section outside every other managed block (or at the end), never inside another block's markers
 * (a files block put before a bake-off block's own "## Bake-off winner" was deleted by every bake-off rewrite).
 * A block found inside another one is moved out. A damaged block (a start marker with no end after it, an end marker with
 * no start before it, or either one twice) is refused: replacing around it would leave the damaged one on the page.
 */
export function putBlock(body: string, start: string, end: string, block: string) {
  const at = body.indexOf(start);
  const to = at >= 0 ? body.indexOf(end, at) : -1;
  const count = (marker: string) => body.split(marker).length - 1;
  if (count(start) > 1 || count(end) > 1 || (at >= 0) !== (to >= 0) || (at < 0 && body.includes(end))) {
    // short enough to stay whole where callers clip a note
    throw new Error(`damaged ${start} block (unbalanced or repeated markers); page not changed: keep one start and one end line, or delete both`);
  }
  if (at >= 0 && to > at) {
    const nested = managedSpansOf(body).some((s) => s.at < at && s.to >= to + end.length);
    if (!nested) return body.slice(0, at) + block + body.slice(to + end.length);
    // take it out of the outer block (with the blank lines it was set off by), then place it as a new one
    const left = body.slice(0, at);
    const right = body.slice(to + end.length);
    const blankBefore = /\n\n$/.test(left);
    body = left.replace(/\n+$/, '') + (left.trim() ? (blankBefore ? '\n\n' : '\n') : '') + right.replace(/^\n+/, '');
  }
  const spans = managedSpansOf(body);
  let section = null;
  for (const m of body.matchAll(/^##\s/gm)) {
    if (!spans.some((s) => m.index > s.at && m.index < s.to)) {
      section = m;
      break;
    }
  }
  return section ? `${body.slice(0, section.index)}${block}\n\n${body.slice(section.index)}` : `${body.replace(/\s*$/, '')}\n\n${block}\n`;
}

// ---------------------------------------------------------------------------------------------
// The files block `pixelriver wiki sync` keeps on an asset page: the shipped files of its folders (frontmatter `pixelriver_files`)
// with what their provenance records say (source, model, derivation, prompt or recipe, license) and, under each file, its
// row of `pixelriver audit receipts` (recipe, run, who approved, whether it is still what the run shipped).

export const FILES_BLOCK_START = '<!-- pixelriver:sync:files:start -->';
export const FILES_BLOCK_END = '<!-- pixelriver:sync:files:end -->';

/** The shipped records (file still there) that one of `entries` names: the file itself, or a folder it is in. */
export function recordsUnder(root: string, records: ReturnType<typeof assetRecordMap>, entries: string[] | null | undefined) {
  const list = (entries ?? []).map((e) => String(e).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')).filter(Boolean);
  const out = [];
  for (const [asset, rec] of records) {
    if (!isShippedSource(asset) || asset.split('/').includes('..')) continue;
    if (!list.some((e) => asset === e || asset.startsWith(`${e}/`))) continue;
    if (!existsSync(path.join(root, ...asset.split('/')))) continue;
    out.push({ asset, rec });
  }
  return out.sort((a, b) => (a.asset < b.asset ? -1 : a.asset > b.asset ? 1 : 0));
}

const sizeOf = (root: string, asset: string) => {
  try {
    return statSync(path.join(root, ...asset.split('/'))).size;
  } catch {
    return null;
  }
};

/** One record's license as a line. */
function licenseText(l: unknown) {
  if (!isRecord(l)) return 'no license recorded: check the source';
  return `${l.commercial === true ? 'commercial use: yes' : l.commercial === false ? 'commercial use: NO' : 'commercial use: conditional or unknown'}${l.summary ? `; ${line(l.summary, 200)}` : ''}${Array.isArray(l.obligations) && l.obligations.length ? `; credit: ${l.obligations.map((o) => line(o, 120)).join('; ')}` : ''}`;
}

/** Longest prompt or recipe the files block writes out; a longer one is named by its committed provenance record. */
export const INLINE_PROMPT_MAX = 300;
/** Most prompt and recipe text one files block writes out in all; past it each is named by its committed record. */
const INLINE_PROMPTS_BUDGET = 2400;
/** Characters of a derivation's processing the files list shows per file. */
const PROCESSING_SHOWN = 60;
/** Most texts named one by one by their record; more are named in one line. */
const POINTERS_LISTED = 5;
/** Most texts one files block writes out (texts with no committed record are always written out, up to this). */
const TEXTS_LISTED = 60;

/** The committed provenance record of a shipped file (`pixelriver/provenance/<file>.json`, project-relative), or null. */
function committedRecord(root: string, asset: string) {
  const file = `${path.join(projectPaths(root).provenanceDir, ...asset.split('/'))}.json`;
  return existsSync(file) ? path.relative(root, file).split(path.sep).join('/') : null;
}

const fileNames = (files: string[], n = 6) => files.slice(0, n).map((f) => code(f)).join(', ') + (files.length > n ? ` and ${files.length - n} more` : '');

/**
 * The "### Prompt or recipe" lines of a files block: each text written out (a fenced block) while it is short
 * (INLINE_PROMPT_MAX) and the block's budget (INLINE_PROMPTS_BUDGET) lasts, or when its record is not committed (the
 * page is then the only copy in the repository); the others are named by the committed record that holds them in full,
 * one by one when there are a few, else in one line, so a large family's page stays short.
 */
function promptLines(root: string, texts: Array<{ kind: string; field: { text: string }; files: string[] }>) {
  const L = [];
  const linked = [];
  let room = INLINE_PROMPTS_BUDGET;
  let written = 0;
  for (const t of texts) {
    const text = String(t.field.text);
    const record = text.length > INLINE_PROMPT_MAX || text.length > room ? committedRecord(root, t.files[0]) : null;
    if (record) {
      linked.push({ ...t, text, record });
    } else if (written < TEXTS_LISTED) {
      L.push(`- ${fileNames(t.files)}: ${t.kind === 'prompt' ? 'prompt' : 'how it was made'}:`, ...fieldLines(t.field));
      room -= text.length;
      written += 1;
    }
  }
  if (linked.length <= POINTERS_LISTED) {
    for (const t of linked) L.push(`- ${fileNames(t.files)}: ${t.kind === 'prompt' ? `prompt of ${t.text.length} characters` : `how it was made (${t.text.length} characters)`}, in full in ${code(t.record)}: "${md(t.text, 100)}${t.text.length > 100 ? '…' : ''}"`);
  } else {
    const files = linked.flatMap((t) => t.files);
    L.push(`- ${linked.length}${L.length ? ' more' : ''} prompts or recipes, for ${fileNames(files, 4)}: each in full in that file's provenance record, \`pixelriver/provenance/<file>.json\` (e.g. ${code(linked[0].record)})`);
  }
  return L;
}

/** The rows of `pixelriver audit receipts` by path (as the file system compares names), read on the first call. */
export type ShippedLookup = () => ReadonlyMap<string, ShippedRow>;
const rowKey = (p: string) => foldCase(p.replace(/\\/g, '/'));

/**
 * The listing's rows (recipes/shipped.mts shippedFiles), read once, on the first call: a sync passes one lookup to every
 * page it writes, so the receipts are read once per sync, and not at all when no files block lists a file. The module is
 * loaded then too, not with this one: lint and the hooks load this module and never write a files block. `env` names
 * the PixelRiver home whose provider cards give a step's licence (default: this process's); `records`, the provenance
 * records the caller has read already.
 */
export function shippedLookup(root: string, env: Readonly<Record<string, string | undefined>> = process.env, records?: readonly unknown[]): ShippedLookup {
  let rows: Map<string, ShippedRow> | null = null;
  return () => {
    if (!rows) {
      const { shippedFiles }: typeof Shipped = createRequire(import.meta.url)('../recipes/shipped.mts');
      rows = new Map(shippedFiles(root, { env, records }).rows.map((r) => [rowKey(r.path), r]));
    }
    return rows;
  };
}

/** Who approved, as the listing's `approval.by` says it. */
const APPROVER: Readonly<Record<string, string>> = { person: 'the person', 'stand-in': 'a stand-in, not judged by the owner', agent: 'the agent' };
/** A match against a recipe run, in plain words after its own name. */
const MATCH_WORDS: Readonly<Record<Exclude<ShippedMatch, 'outside a run' | 'no receipt' | 'not on this machine'>, (row: ShippedRow) => string>> = {
  result: () => 'the file is what the run shipped',
  derived: (row) => `made from the run's result by ${row.chain.length === 1 ? 'a recorded step' : `${row.chain.length} recorded steps`}`,
  changed: (row) => (row.shipped ? 'edited since the run shipped it, with no recorded step between' : 'not the file its record pins, and the run is neither here nor committed'),
  'receipt damaged': () => 'the run\'s receipt does not verify, so it vouches for nothing',
  'run open': () => 'the run is not sealed yet',
  'record owed': () => 'the file is what the run shipped, and no provenance record names the run yet',
};

/**
 * The line under a file in the files block: its row of `pixelriver audit receipts`, so the page and the listing say the
 * same (the recipe and its revision and preset, the run, who approved, and the row's match, by name and in plain words).
 * Work outside a run and a file with no receipt say so; a file the listing could not read says the listing names why.
 */
export function receiptLine(row: ShippedRow | undefined) {
  if (!row) return '  - Not listed by `pixelriver audit receipts`: its problems say why';
  const recipe = row.recipe ? `Recipe ${code(row.recipe.id)} revision ${row.recipe.revision}${row.recipe.preset ? `, preset ${code(row.recipe.preset)}` : ''}` : null;
  const run = row.run !== null ? code(row.run) : 'not named';
  if (row.match === 'outside a run') return `  - Made outside a run${row.work ? `, ${md(workWords(row.work), 200)}` : ''}${row.run !== null ? ` (its receipt: ${run}${row.editedSinceReceipt ? '; changed since that receipt' : ''})` : ''}`;
  if (row.match === 'no receipt') return '  - No receipt: made before receipts';
  if (row.match === 'not on this machine') return `  - ${recipe ? `${recipe}, run` : 'Run'} ${run}: not on this machine (the run is neither here nor committed)`;
  const a = row.approval;
  const aside = row.setAsideAfter ? `, then set aside by the person after its approval (${md(row.setAsideAfter.at, 40)}): the approval no longer stands` : '';
  const approval = a ? `approved by ${APPROVER[a.by] ?? md(a.by, 40)}${a.approves === 'an earlier link' ? ' (an earlier link, not this file)' : ''}${aside}` : row.match === 'receipt damaged' ? 'no approval shown' : 'not approved';
  return `  - ${recipe ?? 'Recipe not known'}, run ${run}: ${approval}; ${row.match} (${MATCH_WORDS[row.match](row)})`;
}

/**
 * The files block for the shipped files under `entries` (folders or files). `shipped`: the listing's rows (default: read
 * for this block alone).
 */
export function filesBlock({ root, records, entries, shipped }: { root: string; records: Map<string, Record<string, any>>; entries: string[]; shipped?: ShippedLookup }) {
  const found = recordsUnder(root, records, entries);
  const rows = found.length ? (shipped ?? shippedLookup(root))() : null;
  const L = [FILES_BLOCK_START, '## Files and records', ''];
  L.push(`Listed by \`pixelriver wiki sync\` from the provenance records of the shipped files in ${(entries ?? []).map((e) => code(e)).join(', ') || 'no folder'}; the next sync rewrites this block, so keep your own notes outside it.`, '');
  if (!found.length) {
    L.push('- No shipped file there has a provenance record yet: record each one (`pixelriver provenance add <file> --source <capability> --how "<recipe>"` for one made in code, `pixelriver provenance derive <src> <dst>` for a converted copy), then run `pixelriver wiki sync` again.');
  }
  for (const { asset, rec } of found.slice(0, MAX_LISTED)) {
    const size = kb(sizeOf(root, asset));
    // the processing's start only: the record keeps all of it, and a family repeats it on every line
    const step = isRecord(rec.derivedFrom) && rec.derivedFrom.processing ? line(rec.derivedFrom.processing, 1000) : '';
    const from = isRecord(rec.derivedFrom) ? `; made from ${code(rec.derivedFrom.asset)}${step ? ` (${md(step, PROCESSING_SHOWN)}${step.length > PROCESSING_SHOWN ? '…' : ''})` : ''}` : '';
    L.push(`- ${code(asset)}${size ? ` (${size})` : ''}: ${md(rec.provider ?? 'unknown', 64)}${rec.capability ? `, ${code(rec.capability)}` : ''}${rec.model ? `, model ${code(rec.model)}` : ''}${from}`);
    if (rows) L.push(receiptLine(rows.get(rowKey(asset))));
  }
  if (found.length > MAX_LISTED) L.push(`- … ${found.length - MAX_LISTED} more`);
  // one prompt or recipe per distinct text, with the files it made
  const texts = new Map();
  for (const { asset, rec } of found) {
    const fields = promptFields(rec.request?.summary);
    const recipe = fields.length ? null : recipeOf(rec);
    const text = fields[0]?.text ?? recipe;
    if (!text) continue;
    const key = `${fields.length ? 'prompt' : 'recipe'}\u0000${text}`;
    if (!texts.has(key)) texts.set(key, { kind: fields.length ? 'prompt' : 'recipe', field: fields[0] ?? { text: recipe }, files: [] });
    texts.get(key).files.push(asset);
  }
  L.push('', '### Prompt or recipe', '');
  if (!texts.size) L.push('- The records hold no prompt or recipe: write it here so the files can be made again (the drawing routine and its parameters, or the prompt).');
  L.push(...promptLines(root, [...texts.values()]));
  L.push('', '### License', '');
  const licenses = new Map();
  for (const { asset, rec } of found) {
    const l = licenseText(rec.license);
    if (!licenses.has(l)) licenses.set(l, []);
    licenses.get(l).push(asset);
  }
  for (const [l, files] of licenses) L.push(`- ${sentence(md(l, 600))} (${files.length === 1 ? code(files[0]) : `${files.length} files`})`);
  if (!licenses.size) L.push('- None recorded.');
  L.push('- `pixelriver services licenses` checks every shipped file against its record.');
  L.push(FILES_BLOCK_END);
  return L.join('\n');
}

/**
 * Create or update an asset page that lists shipped files from their records (`pixelriver wiki sync`): frontmatter
 * `pixelriver_files` holds the folders or files it lists (`entries` are added to them, and retired ones, gone with their
 * record, are dropped: `retiredEntries`), the files block is rewritten, and everything else on the page is kept. A new
 * page is a draft with TODO(pixelriver) lines for what records cannot say (what the family is, why its method reaches the
 * look, the Integration). Nothing is written through a link. Returns `{ rel, file, created, changed, added, listed,
 * pruned }` (`added`: the entries this write added to the list, `listed`: how many it lists now, `pruned`: the entries
 * dropped), or null when the page does not exist and `create` is false. `shipped`: the listing's
 * rows (shippedLookup), one lookup for every page a sync writes; default: read for this page alone.
 */
export function writeFilesPage({ root, wikiRoot, rel, entries = [], records, shipped, title, aspect = null, source = null, create = true, now = new Date() }: {
    root: string; wikiRoot: string; rel: string; entries?: string[]; records?: Map<string, Record<string, any>>; shipped?: ShippedLookup;
    title?: string; aspect?: string | null; source?: string | null; create?: boolean; now?: Date;
  }) {
  const file = path.join(wikiRoot, ...rel.split('/'));
  const link = symlinkInChain(wikiRoot, rel.split('/'));
  if (link) throw new Error(`${link} is a symbolic link or junction, so the asset page was not written through it`);
  const recs = records ?? assetRecordMap(root);
  const rows = shipped ?? shippedLookup(root);
  if (!existsSync(file)) {
    if (!create) return null;
    const name = title ?? prettify(path.posix.basename(rel, '.md'));
    const block = filesBlock({ root, records: recs, entries, shipped: rows });
    const body = [
      `# ${name}`,
      '',
      `Part of the [game wiki](/game.md). TODO(pixelriver): one sentence: what ${aspect ? `the **${md(aspect, 64)}** asset family` : 'this asset family'} is and where it appears in the game; link this page from /art/direction.md or /audio/direction.md (or the page of the thing it depicts).`,
      '',
      block,
      '',
      '## Source',
      '',
      `${source ? `${code(source)} (pixelriver/project.json aspects.${md(aspect ?? '', 64)}). ` : ''}TODO(pixelriver): how it was made and why this method reaches the target look or sound (its aspect's Look breakdown on /art/direction.md, or /audio/direction.md). For files a recipe run made, say how in these words, "See the files block: written from the receipts.", and do not retype the recipe, run or prompt.`,
      '',
      '## Integration',
      '',
      INTEGRATION_TODO,
      '',
      '## Open questions',
      '',
      'None.',
      '',
    ].join('\n');
    const listed = [...new Set(entries)];
    newPage(wikiRoot, rel, { type: 'Asset', title: name, description: `${aspect ?? path.posix.basename(rel, '.md')}: shipped files listed from their provenance records`, tags: ['asset'], status: 'draft', extra: { ...(aspect ? { aspect } : {}), pixelriver_files: listed }, body, now });
    return { rel, file, created: true, changed: true, added: listed.length, listed: listed.length, pruned: [] };
  }
  if (lstatSync(file).isSymbolicLink() || !statSync(file).isFile()) throw new Error(`${rel} is a link or not a file, so it was not changed`);
  const raw = readFileSync(file, 'utf8');
  const parsed = parseFrontmatter(raw);
  if (parsed.error) throw new Error(`${rel} has frontmatter that does not parse (${parsed.error.message}), so it was not changed`);
  const have = Array.isArray(parsed.data.pixelriver_files) ? parsed.data.pixelriver_files.map(String) : typeof parsed.data.pixelriver_files === 'string' ? [parsed.data.pixelriver_files] : [];
  const pruned = retiredEntries(root, recs, have);
  const kept = have.filter((e) => !pruned.includes(e));
  const all = [...new Set([...kept, ...entries])];
  // what this write added to the page's list, and how many entries it lists now
  const counts = { added: all.length - new Set(kept).size, listed: all.length };
  const body = putBlock(parsed.body, FILES_BLOCK_START, FILES_BLOCK_END, filesBlock({ root, records: recs, entries: all, shipped: rows }));
  const data: Record<string, unknown> = { ...parsed.data, pixelriver_files: all };
  if (aspect && !data.aspect && !data.aspects) data.aspect = aspect;
  if (body === parsed.body && JSON.stringify(data) === JSON.stringify(parsed.data)) return { rel, file, created: false, changed: false, pruned, ...counts };
  writeFileSync(file, keepEndings(raw, stringifyFrontmatter(data, body)));
  return { rel, file, created: false, changed: true, pruned, ...counts };
}

/**
 * The `pixelriver_files` entries of a page that are retired: the file or folder is gone from the project and no provenance
 * record is for it or under it (`pixelriver provenance retire` moves both out). An entry whose record remains is kept: that
 * file went missing, and lint's asset-file-missing says so.
 * @param records asset → record
 */
export function retiredEntries(root: string, records: Map<string, Record<string, any>>, entries: string[]) {
  return entries.filter((raw) => {
    const e = entryPath(raw);
    return Boolean(e) && !e.split('/').includes('..') && !existsSync(path.join(root, ...e.split('/'))) && !entryHasRecord(records, e);
  });
}

/**
 * Every provenance record readAllAssetMeta reads, by asset path; empty when they cannot be read (the pages then say
 * no record exists).
 */
export function assetRecordMap(root: string): Map<string, Record<string, any>> {
  try {
    return new Map(readAllAssetMeta(root).filter((r) => typeof r?.asset === 'string').map((r) => [r.asset, r]));
  } catch {
    return new Map();
  }
}

/** A `pixelriver_files` entry as a project path: forward slashes, no leading `./`, no trailing slash. */
export function entryPath(raw: unknown) {
  return String(raw).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

/**
 * Does a provenance record (any that readAllAssetMeta reads: pixelriver/provenance/, the legacy .pixelriver/assets-meta/ and
 * .pixelriver/images-meta/) belong to `entry`, the file itself or a file under the folder it names? Such an entry is kept by
 * `pixelriver wiki sync`; lint's asset-file-missing asks for the file back or its record deleted.
 * @param records asset → record
 */
export function entryHasRecord(records: Map<string, Record<string, any>>, entry: string) {
  const e = entryPath(entry);
  for (const asset of records.keys()) if (asset === e || asset.startsWith(`${e}/`)) return true;
  return false;
}
