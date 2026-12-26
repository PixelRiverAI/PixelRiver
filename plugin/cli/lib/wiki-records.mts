// Generated wiki records: the bookkeeping a builder used to keep by hand, written from data.
//   pixelriver wiki tick <page> <item>… --evidence <ref…>   tick a checklist item and cite its evidence the way lint reads it
//   pixelriver wiki sync                                    regenerate what the data already says: the verification page's
//                                                     scenario table, asset pages' file and bake-off blocks, made-up
//                                                     generated.at stamps
//   pixelriver wiki note final                              draft game.md's Final note from the records
// Human prose is never rewritten: generated text sits in managed blocks (HTML comment markers) or replaces one line.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { styled, textStyle } from './eol.mts';
import { normalizeText, parseFrontmatter } from './frontmatter.mts';
import { isIsoDateTime, isoDateTime, stampForPath } from './dates.mts';
import { readAgentRuns } from './agent-ledger.mts';
import { AUDIT_NOTES_RE } from './audit-checks.mts';
import { isAuditorRun, notesStartMs, readAuditStops, type AuditStop } from './hooks/subagent-stop.mts';
import { errorCode, errorMessage, field, isFiniteNumber, isInt, isRecord } from './guards.mts';
import { CliError, count } from './output.mts';
import { LOCK_DIR, withLock } from './wiki-learn.mts';
import { QUICK_PICTURE_FIX, quickPictureIn, toPosix } from './paths.mts';
import { OWN_CHOICE, aimText, checkTargets, readTargets } from './game-targets.mts';
import { readProject } from './project.mts';
import { grantedProject } from './machine-record.mts';
import { holdSince } from './owner-hold.mts';
import { IDLE_AFTER_DONE, OPEN_AGENT_MINUTES, approvalsOf, budgetClock, budgetOf, budgetReport, withHold } from './budget.mts';
import { SCENARIOS_DIR } from './kit.mts';
import { parseJsonText, parseScenario } from './scenario-spec.mts';
import { COMPARE_ONLY_FIX, evidenceIndex, freshnessStamp, kindOf, onlyCompareNumbers, outcomeIn, refsIn, resolveRef, scenarioRuns, shortTime, unknownKinds, SCENARIO_RUNS_DIR } from './evidence.mts';
import {
  ASSET_DIR, BUILD_TIME_LINE_RE, CHECKBOX_RE, CHECKLIST_PAGES, CRITIC_BAR, CRITIC_DIMENSIONS, FUTURE_SLACK_MS, HEADING_RE, LIST_ITEM_RE, OPEN_OK_RE, aspectCovered, auditRecord,
  budgetFacts, buildIndexes, bulkOpenCover, checklistItems, contentRoster, criticBarOf, criticLog, criticReading, doneAuditGaps, fenceBlanked, isLookRound, LOOK_ROUND_LINE, roundScores, gitCall, headCommit, labelLeadSource, lineOfKey, loadBundle, mapsGamepad, normalizePagePath,
  projectAspects, rangeFiles, sectionOf, uncoveredShipped, wikiRootFor, wikiStampTimes,
} from './wiki.mts';
import { claimOf, computeLanes, criticSummary, dimLabel, planOutline, readOrchestration, waivedText } from './progress.mts';
import { CORE_LOOP, areaState, readVerdicts } from './verdicts.mts';
import { reviewOrchestration, reviewStatus } from './review.mts';
import type { BundlePage } from './wiki.mts';
import { askedItems, readBrief, requestBlocks } from './wiki-request.mts';
import { wikiHealth } from './wiki-owners.mts';
import { ASSET_BLOCK_START, recordsUnder, shippedLookup, writeAssetPage, writeFilesPage } from './services/asset-page.mts';
import { readAllAssetMeta, symlinkInChain } from './services/provenance.mts';
import { audioKindOf } from './aspect-names.mts';
import { FEEL_LATEST } from './feel.mts';
import { backgroundEndsWithRun } from './unattended.mts';

// ---------------------------------------------------------------------------------------------
// Pages: read and write a page's text as it is (line endings kept), never through a link.

/**
 * @param rel bundle-relative
 */
function readPage(wikiRoot: string, rel: string) {
  const link = symlinkInChain(wikiRoot, rel.split('/'));
  if (link) throw new CliError(`${link} is a symbolic link or junction, so it is not read or written through`, 1);
  const file = path.join(wikiRoot, ...rel.split('/'));
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (err) {
    if (errorCode(err) === 'ENOENT') throw new CliError(`${rel} does not exist in the wiki`, 1);
    throw err;
  }
  const style = textStyle(raw);
  const text = normalizeText(raw);
  const { data, body, error } = parseFrontmatter(text);
  return { rel, file, style, text, head: text.slice(0, text.length - body.length), body, data, error, bodyLine: text.slice(0, text.length - body.length).split('\n').length };
}

function writePage(page: ReturnType<typeof readPage>, text: string) {
  writeFileSync(page.file, styled(text, page.style));
}

const mtimeOf = (file: string) => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
};

/**
 * `s` on one line, at most `max` characters: cut at the last sentence or clause end in its second half, else at the last
 * word end, with "…" (never mid-word). One token longer than `max` is cut where it must be.
 */
export function clipText(s: unknown, max: number) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const room = t.slice(0, Math.max(1, max - 1));
  let cut = -1;
  for (const m of room.matchAll(/[.;!?](?=\s)/g)) if (m.index >= room.length / 2) cut = m.index;
  if (cut < 0) cut = t[room.length] === ' ' ? room.length : room.lastIndexOf(' ');
  if (cut <= 0) cut = room.length;
  const head = t.slice(0, cut).replace(/[\s,;:.—–-]+$/, '');
  return `${head || t.slice(0, room.length)}…`;
}

/** A gap's reason without a "left open:" or "n/a:" it already starts with (never "left open: left open: …"). */
const GAP_LEAD_RE = new RegExp(`^\\s*${labelLeadSource('left open|n\\/a')}\\s*`, 'i');
export function stripGapLead(s: unknown) {
  let t = String(s ?? '');
  for (let m = GAP_LEAD_RE.exec(t); m && m[0]; m = GAP_LEAD_RE.exec(t)) t = t.slice(m[0].length);
  return t.trim();
}
/** An item's "left open:" label (bold or not) and the reason after it (group 3). */
const LEFT_OPEN_RE = new RegExp(`${labelLeadSource('left open')}\\s*(.*)$`, 'i');

/** Text for one markdown table cell or list line: no line breaks, pipes escaped, no comment or template markers. */
const cell = (s: unknown, max = 300) =>
  String(s ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/<!--/g, '<!- -')
    .replace(/\{\{/g, '{ {')
    .replace(/TODO\(pixelriver\)/gi, 'TODO (pixelriver)')
    .replace(/\|/g, '\\|')
    .trim()
    .slice(0, max);

// ---------------------------------------------------------------------------------------------
// pixelriver wiki tick

/** "- [x] " and the text after it; `bullet` is everything before the box. */
const ITEM_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX~\-/])\]\s+(.*)$/;
/**
 * Where a claim's own tail starts: " — evidence: …", " - left open: …", " — n/a: …"; without the dash only after a
 * clause end ("…shows. Evidence: …"; a comma ends no clause) or as a bold label (" **evidence**: …", " **Evidence:** …"),
 * so a task that says "Capture evidence: the title and HUD" or "Collect the logs, evidence: timings" keeps its words.
 */
const TAIL_RE = /\s+[—–-]{1,2}\s*(?:\*\*|__)?(?:evidence|left open|n\/a)(?:\*\*|__)?\s*:|(?<=[.;)!?])\s+(?:\*\*|__)?(?:evidence|left open)(?:\*\*|__)?\s*:|\s(?:\*\*|__)(?:evidence|left open)(?::(?:\*\*|__)|(?:\*\*|__)\s*:)/i;

/**
 * The checkbox items of a page, in order: `{ n, index, end, bullet, mark, text, claim, ticked }` (`index`..`end` are the
 * file lines the item spans: an item wrapped over indented lines is one item). Fenced code is skipped.
 * @param text the page's whole text
 */
export function pageItems(text: string) {
  const lines = String(text).split('\n');
  const out = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const m = ITEM_RE.exec(line);
    if (!m) continue;
    const indent = /^\s*/.exec(line)![0].length;
    let end = i;
    const parts = [m[3].trim()];
    // wrapped lines: indented deeper than the bullet, not a list item, a heading or blank
    while (end + 1 < lines.length) {
      const next = lines[end + 1];
      if (!next.trim() || HEADING_RE.test(next) || LIST_ITEM_RE.test(next) || /^\s{0,3}(`{3,}|~{3,})/.test(next) || /^\s*\|/.test(next)) break;
      if (/^\s*/.exec(next)![0].length <= indent) break;
      parts.push(next.trim());
      end += 1;
    }
    const whole = parts.join(' ');
    const tail = TAIL_RE.exec(whole);
    const claim = (tail ? whole.slice(0, tail.index) : whole).trim();
    out.push({ n: out.length + 1, index: i, end, bullet: m[1], mark: m[2], text: whole, claim, ticked: m[2] === 'x' || m[2] === 'X' });
  }
  return out;
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();

/** The items that share the most words of 4 letters or more with `want`, at most 3, as a refusal names them; empty when none does. */
function closestItems(items: ReturnType<typeof pageItems>, want: string): string {
  const words = new Set(want.match(/[a-z0-9]{4,}/g) ?? []);
  return items
    .map((it) => ({ it, shared: new Set((norm(it.claim).match(/[a-z0-9]{4,}/g) ?? []).filter((w) => words.has(w))).size }))
    .filter((x) => x.shared > 0)
    .sort((a, b) => b.shared - a.shared || a.it.n - b.it.n)
    .slice(0, 3)
    .map(({ it }) => `#${it.n} ${it.claim.slice(0, 70)}`)
    .join('; ');
}

/**
 * The items `selectors` name: "#3", "#3-5", a line as the list prints it ("#3 [ ] the text") or as the page has it
 * ("- [ ] the text"), or the text of one item (a unique part of its claim). A text that is no item's names the closest
 * ones in its refusal and ticks none: a tick is a claim about one task.
 */
export function pickItems(items: ReturnType<typeof pageItems>, selectors: Iterable<unknown>) {
  const picked = new Map();
  for (const raw of selectors) {
    const sel = String(raw).trim();
    const num = /^#(\d+)(?:\s*-\s*#?(\d+))?$/.exec(sel.replace(/^(#\d+)\s+\[[^\]]?\]\s.*$/s, '$1'));
    if (num) {
      const [a, b] = [Number(num[1]), Number(num[2] ?? num[1])];
      if (a < 1 || b < a || b > items.length) throw new CliError(`${sel}: the page has ${count(items.length, 'checklist item')} (pixelriver wiki tick <page> lists them)`, 2);
      for (let n = a; n <= b; n++) picked.set(n, items[n - 1]);
      continue;
    }
    const want = norm(sel.replace(/^(?:[-*+]\s+)?\[[^\]]?\]\s+/, ''));
    if (!want) throw new CliError('an item selector is empty: give the item text or #n', 2);
    let found = items.filter((it) => norm(it.claim).includes(want));
    if (found.length > 1) {
      const exact = found.filter((it) => norm(it.claim) === want);
      if (exact.length === 1) found = exact;
    }
    if (!found.length) {
      const close = closestItems(items, want);
      throw new CliError(`no checklist item matches "${sel.slice(0, 80)}" (${close ? `closest: ${close}; ` : ''}pixelriver wiki tick <page> lists them with their #n)`, 1);
    }
    if (found.length > 1) throw new CliError(`"${sel.slice(0, 80)}" matches ${found.length} items (${found.slice(0, 5).map((it) => `#${it.n} ${it.claim.slice(0, 40)}`).join('; ')}): use #n`, 1);
    picked.set(found[0].n, found[0]);
  }
  return [...picked.values()].sort((a, b) => a.n - b.n);
}

/**
 * `unit:<file>#<test name with spaces>` as it is written on the page: the name in double quotes, the form a reader of
 * the line (evidence.mts refsIn) takes whole. Any other evidence value, and a name that holds a double quote, is
 * returned as given.
 * @param item one --evidence value
 */
function quotedUnit(item: string) {
  const m = /^unit:(\S+?)#(.*\S)$/.exec(item);
  if (!m) return item;
  const name = m[2].replace(/^"(.*)"$/, '$1');
  return /\s/.test(name) && !name.includes('"') ? `unit:${m[1]}#"${name}"` : item;
}

/** A token that names a file: a path with a folder and an extension. */
const PATHLIKE_RE = /^(?:\.{1,2}\/)?(?:[\w.@-]+\/)+[\w.@{},*-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/;

/**
 * Check what `--evidence` cites: each typed reference (evidence.mts EVIDENCE_KINDS: scenario:, capture:, unit:,
 * browser:, boot:, device:, owner:, perf:) resolves, each path exists (in the project, the wiki or next to the page; a range
 * `h2..h6.png` when every file does). Other text (a measured number, a state value) is taken as it is; a `word:` token
 * of a kind PixelRiver does not check is a note. Returns the problems (empty when all is fine) and the notes.
 */
function evidenceProblems(items: string[], { projectRoot, wikiRoot, pageRel, index }: { projectRoot: string; wikiRoot: string; pageRel: string; index: ReturnType<typeof evidenceIndex> }) {
  const problems = [];
  const notes = unknownKinds(items).map((u) => u.note);
  const bases = [projectRoot, wikiRoot, path.join(wikiRoot, path.posix.dirname(pageRel))];
  const exists = (rel: string) => bases.some((b) => existsSync(path.join(b, ...rel.split('/'))));
  for (const item of items) {
    // one --evidence value "unit:<file>#<test name with spaces>" is one reference, the whole name included
    const whole = /^unit:(\S+#.*\S)\s*$/.exec(item.trim());
    const refs = whole ? [{ kind: 'unit', value: whole[1], name: whole[1], sub: null, raw: `unit:${whole[1]}` }] : refsIn(item);
    if (refs.length) {
      for (const ref of refs) {
        // the kinds that read .pixelriver/ (runs, captures, device records) cannot be checked in a checkout where nothing ran
        if (kindOf(ref.kind)?.scratch && !index.hasScratch()) {
          problems.push(`${ref.raw}: this checkout has no .pixelriver/ (nothing has run here): run the check first`);
          continue;
        }
        const r = resolveRef(index, ref);
        if (!r.ok) problems.push(`${ref.raw}: ${r.reason}`);
        else if (r.note) notes.push(r.note);
      }
      continue;
    }
    for (const token of item.split(/[\s,;()]+/).map((t) => t.replace(/^[`'"]+|[`'".:]+$/g, '')).filter((t) => PATHLIKE_RE.test(t))) {
      const rel = token.replace(/^\.\//, '');
      if (exists(rel)) continue;
      const range = rangeFiles(rel);
      if (range && range.every(exists)) continue;
      problems.push(`${rel}: no such file in the project or the wiki`);
    }
  }
  return { problems, notes: [...new Set(notes)] };
}

/** tickItems' arguments after the project root: tickItemsUnlocked's own (wikiRoot, page, options). */
type TickRest = Parameters<typeof tickItemsUnlocked> extends [string, ...infer R] ? R : never;

/**
 * `pixelriver wiki tick`: tick checklist items with their evidence (`- [x] <claim> — evidence: <refs>[: <note>] (as of <sha>[;
 * covers: <files> #<digest>])`), record them as known gaps (`- [ ] <claim> — left open: <reason>`), or mark them as not
 * applying to this game (`na`: `- [ ] <claim> — n/a: <why>`, which lint and the plan's count take as closed, never as a
 * gap). With no selector and no `allOpen`, it lists the items. The evidence must exist (references resolve, paths exist)
 * or nothing is written. A wrapped item becomes one line. The freshness stamp names the commit the tick was made at
 * (with git) and the files `covers` names (files or folders in the project), so lint shows the tick as historical once
 * they change. `page` is bundle-relative ("plan.md", "polish/juice.md"; ".md" may be left out); `commit` (tests)
 * replaces the git lookup of HEAD; the result's `notes` say what the evidence check could not prove (a kind PixelRiver
 * does not check, a test whose run it does not record).
 */
export function tickItems(projectRoot: string, ...rest: TickRest): { page: string; items: ReturnType<typeof pageItems>; changed: Array<{ n: number; line: number; before: string; after: string }>; notes: string[] } {
  // one tick at a time per project: parallel ticks of the same page must not lose a box
  return withLock(path.join(projectRoot, LOCK_DIR, 'wiki-tick.lock'), () => tickItemsUnlocked(projectRoot, ...rest), { what: String(rest[1] ?? 'the page') });
}

function tickItemsUnlocked(projectRoot: string, wikiRoot: string, page: string, { items: selectors = [], evidence = [], note, gap, na, allOpen = false, covers = [], commit }: { items?: string[]; evidence?: string[]; note?: string; gap?: string; na?: string; allOpen?: boolean; covers?: string[] | string; commit?: string | null } = {}) {
  let rel: string;
  try {
    rel = normalizePagePath(page);
  } catch (err) {
    // normalizePagePath (wiki.mts) throws an Error naming what is wrong with the page path
    throw new CliError((err as Error).message, 2);
  }
  const p = readPage(wikiRoot, rel);
  const items = pageItems(p.text);
  const ev = evidence.map((e) => String(e).trim()).filter(Boolean);
  const gapText = typeof gap === 'string' ? stripGapLead(gap.trim().replace(/\s+/g, ' ')) : null;
  const naText = typeof na === 'string' ? stripGapLead(na.trim().replace(/\s+/g, ' ')) : null;
  if (!selectors.length && !allOpen) {
    if (ev.length || gapText || naText !== null) throw new CliError('name the item: its text (a unique part of it) or #n; pixelriver wiki tick <page> lists them', 2);
    return { page: rel, items, changed: [], notes: [] };
  }
  if (naText !== null && (ev.length || gapText !== null || allOpen)) throw new CliError('--na marks an item as not applying to this game, --evidence ticks it and --gap (or --all-open) records it as a known gap: give one of them', 2);
  if (ev.length && gapText !== null) throw new CliError('--evidence ticks an item and --gap records it as a known gap: give one of them', 2);
  if (!ev.length && gapText === null && naText === null) throw new CliError('say what proves it (--evidence <scenario:<name> | capture:<name> | unit:<test file>[#<name>] | browser:<script> | boot:<script> | device:<check> | owner:<area> | perf:<hitch.json> | path | measured value>…), why it is left open (--gap "<reason>") or why it does not apply (--na "<why>")', 2);
  if (gapText !== null && gapText.length < 3) throw new CliError('--gap needs the reason in words ("past the time budget, see the final note")', 2);
  if (naText !== null && naText.length < 3) throw new CliError('--na needs the reason in words ("pixelriver budget says the fun pass is off")', 2);
  if (allOpen && gapText === null) throw new CliError('--all-open records every open item as a known gap: it needs --gap "<reason>"', 2);
  if (allOpen && selectors.length) throw new CliError('--all-open takes no item selector', 2);
  const coverList = (Array.isArray(covers) ? covers : String(covers ?? '').split(',')).map((c) => String(c).trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')).filter(Boolean);
  if (coverList.length && !ev.length) throw new CliError('--covers goes with --evidence: the files that evidence covers', 2);
  for (const c of coverList) {
    if (path.isAbsolute(c) || /^[A-Za-z]:/.test(c) || c.split('/').includes('..') || !existsSync(path.join(projectRoot, ...c.split('/')))) throw new CliError(`--covers ${c}: no such file or folder in the project (give paths from the game's folder: src/combat.ts,src/enemies/)`, 2);
  }
  const chosen = allOpen ? items.filter((it) => !it.ticked && !OPEN_OK_RE.test(it.text)) : pickItems(items, selectors);
  if (!chosen.length) return { page: rel, items, changed: [], notes: [] };
  const notes = [];
  if (ev.length) {
    const quick = quickPictureIn(ev.join(' '));
    if (quick) throw new CliError(`nothing was ticked: ${quick} is ${QUICK_PICTURE_FIX}`, 1);
    const checked = evidenceProblems(ev, { projectRoot, wikiRoot, pageRel: rel, index: evidenceIndex(projectRoot) });
    if (checked.problems.length) throw new CliError(`nothing was ticked: the evidence does not exist: ${checked.problems.join('; ')}`, 1);
    const colourOnly = chosen.find((it) => onlyCompareNumbers(claimOf(it.claim), [...ev, note ?? ''].join('; ')));
    if (colourOnly) throw new CliError(`nothing was ticked: "${clipText(claimOf(colourOnly.claim), 70)}" is about how the game looks: ${COMPARE_ONLY_FIX}`, 1);
    notes.push(...checked.notes);
  }
  // the freshness stamp: the commit the evidence was made at and what it covers (a fresh project with no commit: none)
  const sha = ev.length ? (commit === undefined ? headCommit(projectRoot) : commit) : null;
  const stamp = sha ? freshnessStamp(projectRoot, { commit: sha, covers: coverList }) : null;
  if (ev.length && coverList.length && !stamp) notes.push('--covers was not recorded: the project has no git commit to stamp the tick with (commit first, then tick again)');
  const noteText = typeof note === 'string' && note.trim() ? note.trim().replace(/\s+/g, ' ') : null;
  const lines = p.text.split('\n');
  const changed = [];
  // bottom-up, so the line numbers of the items above stay right
  for (const it of [...chosen].sort((a, b) => b.index - a.index)) {
    const claim = it.claim.replace(/\s*[—–-]+\s*$/, '');
    const after = ev.length
      ? `${it.bullet}[x] ${claim} — evidence: ${ev.map(quotedUnit).join('; ')}${noteText ? `: ${noteText}` : ''}${stamp ? ` ${stamp}` : ''}`
      : naText !== null ? `${it.bullet}[ ] ${claim} — n/a: ${naText}` : `${it.bullet}[ ] ${claim} — left open: ${gapText}`;
    const before = lines.slice(it.index, it.end + 1).join('\n');
    if (before === after) continue;
    lines.splice(it.index, it.end - it.index + 1, after);
    changed.push({ n: it.n, line: it.index + 1, before, after });
  }
  if (changed.length) writePage(p, lines.join('\n'));
  return { page: rel, items, changed: changed.reverse(), notes };
}

// ---------------------------------------------------------------------------------------------
// pixelriver wiki sync

export const SCENARIOS_BLOCK_START = '<!-- pixelriver:sync:scenarios:start -->';
export const SCENARIOS_BLOCK_END = '<!-- pixelriver:sync:scenarios:end -->';
export const SYNC_PARTS = Object.freeze(['scenarios', 'assets', 'stamps']);

/** Every pixelriver/scenarios/*.json: `{ file, spec }` or `{ file, error }`, by file name. */
function scenarioSpecs(projectRoot: string) {
  const dir = path.join(projectRoot, SCENARIOS_DIR);
  let names;
  try {
    names = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.json')).sort();
  } catch {
    return [];
  }
  return names.map((name) => {
    const file = toPosix(path.join(SCENARIOS_DIR, name));
    try {
      return { file, spec: parseScenario(parseJsonText(readFileSync(path.join(dir, name), 'utf8'), file), file) };
    } catch (err) {
      return { file, error: String(errorMessage(err) ?? err) };
    }
  });
}

/** The Last result cell: the newest run's outcome and time, with the last pass when the newest did not pass. */
function lastResult(runs: ReturnType<typeof scenarioRuns>, name: string) {
  const mine = runs.filter((r) => r.results.some((x) => x.name === name));
  if (!mine.length) return 'not run yet';
  const newest = mine[0];
  const outcome = outcomeIn(newest, name);
  if (outcome === 'pass') return `PASS ${shortTime(newest.at)}`;
  const reason = newest.results.find((x) => x.name === name && x.status !== 'pass')?.reason;
  const lastPass = mine.find((r) => outcomeIn(r, name) === 'pass');
  return `${String(outcome ?? 'unknown').toUpperCase()} ${shortTime(newest.at)}${reason ? `: ${reason.slice(0, 120)}` : ''}${lastPass ? `; last PASS ${shortTime(lastPass.at)}` : ''}`;
}

/** The managed scenario table. */
function scenarioBlock(specs: ReturnType<typeof scenarioSpecs>, runs: ReturnType<typeof scenarioRuns>) {
  const L = [SCENARIOS_BLOCK_START, '| Scenario file | Proves | Setup (`inject`) | Last result |', '|---|---|---|---|'];
  for (const s of specs) {
    if (s.error) {
      L.push(`| \`${cell(s.file, 120)}\` | invalid spec | - | ${cell(s.error, 200)} |`);
      continue;
    }
    // a row without error has its spec: scenarioSpecs' error text is never empty (readFileSync's errors and the
    // SpecErrors of parseJsonText and parseScenario, scenario-spec.mts:104 and :761, all carry a message)
    L.push(`| \`${cell(s.file, 120)}\` | ${cell(s.spec!.proves ?? '(no proves)', 300)} | ${s.spec!.inject ? `\`${cell(s.spec!.inject, 80)}\`` : '-'} | ${cell(lastResult(runs, s.spec!.name), 300)} |`);
  }
  L.push('', 'Written by `pixelriver wiki sync` from `pixelriver/scenarios/*.json` and the newest runs in `.pixelriver/scenarios/`; cite a scenario in the wiki as `scenario:` plus its name (its newest pass).', SCENARIOS_BLOCK_END);
  return L.join('\n');
}

/** The generated table's columns, as a header reads them (lower case, markup and brackets dropped). */
const SCENARIO_COLUMNS = ['scenario file', 'proves', 'setup', 'last result'];

/**
 * May the first sync take over this table? Only the template's own: its header names the generated columns and every
 * row is a TODO(pixelriver) hint or empty. A table with rows someone wrote (or other columns) is kept as it is.
 */
function adoptableTable(lines: string[]) {
  const cells = (l: string) => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
  const header = cells(lines[0]).map((c) => c.toLowerCase().replace(/[`*_]/g, '').replace(/\(.*?\)/g, '').trim());
  if (header.length !== SCENARIO_COLUMNS.length || header.some((h, i) => h !== SCENARIO_COLUMNS[i])) return false;
  return lines.slice(1).every((l) => /^\s*\|[\s:|-]*$/.test(l) || /TODO\(pixelriver\)/.test(l) || cells(l).every((c) => !c || c === '-'));
}

/**
 * The body with the scenario table in `## Scenarios`: the marked block replaced; else the section's first table when it
 * is still the template's (no hand-written rows); else the block goes above a table someone wrote, which is kept (the
 * agent removes it once the generated one covers it); else the section or the block is added. `kept` says a hand-written
 * table was left in place.
 */
function placeScenarioBlock(body: string, block: string): { body: string; kept: boolean } {
  const at = body.indexOf(SCENARIOS_BLOCK_START);
  const to = body.indexOf(SCENARIOS_BLOCK_END);
  if (at >= 0 && to > at) return { body: body.slice(0, at) + block + body.slice(to + SCENARIOS_BLOCK_END.length), kept: false };
  const lines = body.split('\n');
  const blanked = fenceBlanked(body);
  const heads: Array<{ i: number; level: number; title: string }> = [];
  blanked.forEach((l, i) => {
    const h = HEADING_RE.exec(l);
    if (h) heads.push({ i, level: h[1].length, title: h[2].trim() });
  });
  const sec = heads.find((h) => h.level === 2 && /^scenarios$/i.test(h.title.replace(/[*_`]/g, '')));
  const blockLines = block.split('\n');
  if (sec) {
    const end = heads.find((h) => h.i > sec.i && h.level <= 2)?.i ?? lines.length;
    let t = -1;
    for (let i = sec.i + 1; i < end; i++) {
      if (/^\s*\|/.test(blanked[i])) {
        t = i;
        break;
      }
    }
    if (t >= 0) {
      let te = t;
      while (te < end && /^\s*\|/.test(blanked[te])) te++;
      if (adoptableTable(lines.slice(t, te))) {
        lines.splice(t, te - t, ...blockLines);
        return { body: lines.join('\n'), kept: false };
      }
      lines.splice(t, 0, ...blockLines, '');
      return { body: lines.join('\n'), kept: true };
    }
    lines.splice(sec.i + 1, 0, '', ...blockLines);
    return { body: lines.join('\n'), kept: false };
  }
  const before = heads.find((h) => h.level === 2 && /^(?:setup scenarios|done audit|known flaky areas|open questions)\b/i.test(h.title));
  const add = ['## Scenarios', '', ...blockLines, ''];
  if (before) {
    lines.splice(before.i, 0, ...add);
    return { body: lines.join('\n'), kept: false };
  }
  return { body: `${body.replace(/\s*$/, '')}\n\n${add.join('\n')}`, kept: false };
}

type SyncOut = { notes: string[]; change(page: string, what: string): unknown };

function syncScenarios(projectRoot: string, wikiRoot: string, out: SyncOut) {
  const specs = scenarioSpecs(projectRoot);
  if (!specs.length) return;
  if (!existsSync(path.join(projectRoot, SCENARIO_RUNS_DIR))) {
    out.notes.push('no scenario runs in .pixelriver/scenarios/ here (a fresh clone, or none ran yet): the scenario table was left as it is');
    return;
  }
  const rel = 'tech/verification.md';
  if (!existsSync(path.join(wikiRoot, rel))) {
    out.notes.push(`${rel} is missing ("pixelriver init" restores it): no scenario table was written`);
    return;
  }
  const p = readPage(wikiRoot, rel);
  if (p.error) {
    out.notes.push(`${rel}: its frontmatter does not parse (${p.error.message}): fix it, then sync again`);
    return;
  }
  const { body, kept } = placeScenarioBlock(p.body, scenarioBlock(specs, scenarioRuns(projectRoot)));
  if (body === p.body) return;
  writePage(p, p.head + body);
  out.change(rel, `scenario table: ${count(specs.length, 'scenario')}, each with its newest result`);
  if (kept) out.notes.push(`${rel}: the hand-written table under ## Scenarios was kept below the generated one (nothing in it was changed): move what only it says (setup notes, extra columns) into the page's prose, then delete it`);
}

/** A folder's own name as a slug, without public/, src/, assets/ and static/ ('' for a folder made only of those). */
function folderSlug(dir: string) {
  const parts = String(dir).split('/').filter((s) => s && !/^(?:public|src|assets|static)$/i.test(s));
  return slugify(parts.join('-'));
}

const slugify = (s: unknown) => String(s).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
/**
 * The words of a file's name without its extension, camelCase split before it is lowercased: "backdrop-land.jpg" →
 * backdrop, land; "tile01.png" → tile, 01; "HeroRun.png" → hero, run; "HUDIcon.png" → hud, icon.
 */
const nameWords = (file: unknown) =>
  path.posix
    .basename(String(file))
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/([a-z\d])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase()
    .split(/[^a-z0-9]+|(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/)
    .filter(Boolean);
/** A page name that is free to use: index and log are the wiki's own. */
const pageName = (slug: string) => (slug === 'index' || slug === 'log' ? `${slug}-files` : slug);

/** A shipped file's media by its extension: 'audio', 'visual' (an image, a model or its texture, a video) or null. */
function fileMedia(file: unknown) {
  const ext = path.posix.extname(String(file)).toLowerCase();
  if (/^\.(?:mp3|ogg|oga|wav|m4a|aac|flac|opus|weba)$/.test(ext)) return 'audio';
  return /^\.(?:png|jpe?g|webp|gif|svg|avif|bmp|tga|ktx2|basis|dds|hdr|exr|glb|gltf|fbx|obj|mp4)$/.test(ext) ? 'visual' : null;
}

/**
 * An aspect's media: from its recorded source's capability ("elevenlabs.sfx-gen", "agent.procedural-music": audio;
 * "openai.image-gen", "agent.code-2d", "meshy.3d-gen": visual), else 'audio' when its name says so (`music`,
 * `jump-sfx`), else null (unknown: "blender.cli", no source).
 */
function aspectMedia(aspect: string, source: unknown) {
  const cap = typeof source === 'string' ? source.toLowerCase().replace(/^[^.]*\./, '') : '';
  if (/(?:^|-)(?:sfx|music|voice|tts|sounds?|audio|speech|bgm)(?:-|$)/.test(cap)) return 'audio';
  if (/(?:^|-)(?:image|2d|3d|icons?|sprites?|textures?|pixel|mesh|models?|video)(?:-|$)/.test(cap)) return 'visual';
  return audioKindOf(aspect) ? 'audio' : null;
}

/**
 * The project aspects as name keys, longest first: "hero-sword" before "hero"; word by word ("act1-bg" is act, 1, bg),
 * each with its media (aspectMedia).
 * @param [sources] aspect → its recorded source (pixelriver/project.json aspects.<name>.source)
 */
const aspectKeys = (aspects: string[], sources: Record<string, unknown> = {}) =>
  aspects
    .map((a) => ({ aspect: a, key: nameWords(a).join('-'), media: aspectMedia(a, Object.hasOwn(sources, a) ? sources[a] : null) }))
    .filter((x) => x.key)
    .sort((a, b) => b.key.length - a.key.length);

/**
 * The family a shipped file belongs to, the same in every sync: a file whose name starts with a project aspect
 * is that aspect's; the files of a folder with a name of its own (public/sfx) are the folder's, also one named after an
 * aspect of another media (public/sfx/ui-click.mp3 with a drawn `ui` aspect); in a folder with none (public/,
 * public/assets/, src/assets/) the files that share the first word of their name are one family ("backdrop-land.jpg",
 * later "backdrop-night.jpg": backdrop). `key` tells the families apart; `name` is its page name.
 * @param file project-relative, posix
 * @param named aspectKeys()
 */
function familyOf(file: string, named: Array<{ aspect: string; key: string; media: string | null }>): { key: string; name: string; aspect: string | null } {
  const words = nameWords(file);
  const stem = words.join('-');
  const dir = path.posix.dirname(String(file));
  const folder = folderSlug(dir);
  const media = fileMedia(file);
  const hit = named.find((x) => (stem === x.key || stem.startsWith(`${x.key}-`)) && !(folder && media && x.media && x.media !== media));
  if (hit) return { key: `aspect:${hit.aspect}`, name: hit.aspect, aspect: hit.aspect };
  if (folder) return { key: `dir:${dir.toLowerCase()}`, name: pageName(folder), aspect: null };
  const first = words.find((w) => !/^\d+$/.test(w)) ?? '';
  return { key: `dir:${dir.toLowerCase()}#${first}`, name: pageName(first.length >= 2 ? slugify(first) : 'shipped-files'), aspect: null };
}

/**
 * The asset families of shipped files no page names, as page names → files (familyOf): an aspect's files go to
 * that aspect's page, the rest of a folder with a name of its own (public/sfx) to the folder's page, the files of a
 * folder with none to one page per first word of their names, whichever of them a sync finds ("backdrop-land.jpg"
 * alone: backdrop). Never a folder: a later file is never claimed by prefix. `keys`: the families a page holds; a
 * folder family and an aspect of the same name (public/sfx/, aspect `sfx`) are the aspect's page.
 * @param byDir folder → files (wiki.mts uncoveredShipped)
 * @param [sources] aspect → its recorded source, for its media (aspectKeys)
 */
export function shippedFamilies(byDir: Map<string, string[]>, aspects: string[] = [], sources: Record<string, unknown> = {}): Map<string, { files: string[]; aspect: string | null; keys: Set<string> }> {
  const named = aspectKeys(aspects, sources);
  const out = new Map();
  for (const files of byDir.values()) {
    for (const f of files) {
      const fam = familyOf(f, named);
      const cur = out.get(fam.name) ?? { files: [], aspect: null, keys: new Set() };
      cur.files.push(f);
      cur.keys.add(fam.key);
      cur.aspect ??= fam.aspect;
      out.set(fam.name, cur);
    }
  }
  return out;
}

/** A page's `pixelriver_files` entries that are files (a folder entry from an older sync has no extension), posix. */
const listedFiles = (data: BundlePage['data']) =>
  (Array.isArray(data?.pixelriver_files) ? data.pixelriver_files : data?.pixelriver_files === undefined ? [] : [data.pixelriver_files])
    .map((e) => String(e).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, ''))
    .filter((e) => e && !e.split('/').includes('..') && /\.[a-z0-9]+$/i.test(path.posix.basename(e)));

/** The decision page a bake-off decision names, wiki-relative, when it exists. */
function decisionRelOf(projectRoot: string, wikiRoot: string, page: unknown) {
  if (typeof page !== 'string' || !page) return null;
  const rel = toPosix(path.relative(wikiRoot, path.join(projectRoot, ...page.split('/'))));
  return rel && !rel.startsWith('..') && existsSync(path.join(wikiRoot, ...rel.split('/'))) ? rel : null;
}

/** "; dropped 24 retired files" when writeFilesPage dropped pixelriver_files entries no longer in the project, else "". */
const prunedText = (r: { pruned?: unknown } | null | undefined) => (Array.isArray(r?.pruned) && r.pruned.length ? `; dropped ${count(r.pruned.length, 'retired file')}` : '');

/**
 * Asset pages from the records: (1) a decided bake-off's block on assets/<aspect>.md rewritten from the bake-off and
 * the provenance records (a record added later, the shipped copies), the page's status kept unless the winner
 * changed; (2) a draft page for each project aspect no page covers; (3) a page per folder of shipped files with
 * records that no page names; (4) every page's files block (frontmatter `pixelriver_files`) rewritten from the records.
 * `onlyExisting` (after a provenance command) does (1) and (4) for pages that exist, and creates none. `env` is the
 * command's: the PixelRiver home the listing's rows would read cards from (the page line reads none).
 */
export async function syncAssets(projectRoot: string, wikiRoot: string, project: ReturnType<typeof readProject>, out: SyncOut, { now = new Date(), onlyExisting = false, env = process.env }: { now?: Date; onlyExisting?: boolean; env?: Readonly<Record<string, string | undefined>> } = {}) {
  let list: ReturnType<typeof readAllAssetMeta> = [];
  let read: typeof list | undefined;
  try {
    list = read = readAllAssetMeta(projectRoot).filter((r) => typeof r?.asset === 'string');
  } catch {
    list = [];
  }
  const records = new Map(list.map((r) => [r.asset, r]));
  // the rows of `pixelriver audit receipts`, read once for every files block this sync writes (and only if one lists a
  // file), from the records read here
  const shipped = shippedLookup(projectRoot, env, read);
  const assetPagesNow = () => loadBundle(wikiRoot).filter((p) => p.path.startsWith(`${ASSET_DIR}/`));
  const aspects = projectAspects(project);
  // (1) decided bake-offs
  if (aspects.length && existsSync(path.join(projectRoot, '.pixelriver', 'bakeoffs'))) {
    const { currentBakeoff, explain } = await import('./services/bakeoff.mts');
    const pages = assetPagesNow();
    for (const aspect of aspects) {
      let b = null;
      try {
        b = currentBakeoff(projectRoot, aspect);
      } catch {
        b = null;
      }
      const d = b?.data?.decision;
      // d?.label set means b is (d is read from b?.data)
      if (!d?.label || !b!.data.candidates.some((c) => c.label === d.label)) continue;
      const rel = `${ASSET_DIR}/${aspect}.md`;
      const own = pages.find((p) => p.path === rel);
      // another page covers the aspect (its frontmatter names it): that page is the record, nothing is added
      if (own ? !own.text.includes(ASSET_BLOCK_START) : onlyExisting || aspectCovered(pages, aspect)) continue;
      try {
        const r = writeAssetPage({ root: projectRoot, wikiRoot, b: b!, label: d.label, decidedBy: d.decidedBy, explainText: explain(d.decidedBy), via: d.via, decisionRel: decisionRelOf(projectRoot, wikiRoot, d.page), now, date: d.at && Number.isFinite(Date.parse(d.at)) ? new Date(d.at) : now, refresh: true, shipped });
        if (r.changed) out.change(r.rel, r.created ? 'bake-off winner page written (fill its Integration)' : 'bake-off block rewritten from the bake-off and the provenance records');
      } catch (err) {
        out.notes.push(`${rel}: ${String(errorMessage(err) ?? err).slice(0, 200)}`);
      }
    }
  }
  if (!onlyExisting) {
    // (2) aspects no page covers: a draft page, with the shipped files of its source when no other aspect shares it
    let pages = assetPagesNow();
    const sources = new Map();
    for (const a of aspects) {
      const src = project.aspects[a]?.source;
      if (typeof src === 'string' && src) sources.set(src, [...(sources.get(src) ?? []), a]);
    }
    for (const aspect of aspects) {
      if (aspectCovered(pages, aspect)) continue;
      const src = typeof project.aspects[aspect]?.source === 'string' ? project.aspects[aspect].source : null;
      const files = src && sources.get(src)?.length === 1 ? [...records.values()].filter((r) => r.capability === src && /^(?:public|src\/assets)\//i.test(r.asset)).map((r) => r.asset) : [];
      try {
        const r = writeFilesPage({ root: projectRoot, wikiRoot, rel: `${ASSET_DIR}/${aspect}.md`, entries: files, records, shipped, aspect, source: src, now });
        if (r?.changed) out.change(r.rel, `draft page for aspect "${aspect}"${files.length ? ` with its ${count(files.length, 'shipped file')}` : ''}: fill what the records cannot say (TODO(pixelriver) lines), then set status: stable${prunedText(r)}`);
      } catch (err) {
        out.notes.push(`${ASSET_DIR}/${aspect}.md: ${String(errorMessage(err) ?? err).slice(0, 200)}`);
      }
      pages = assetPagesNow();
    }
    // (3) shipped files with records that no page names: a page per family (an aspect, a folder or a first name word)
    // that lists the files themselves, never their folder, so a later file is never claimed by prefix
    const sourceOf = Object.fromEntries(aspects.map((a) => [a, project.aspects[a]?.source]));
    const named = aspectKeys(aspects, sourceOf);
    // the families each page's files block already lists: a later file of a family joins that page, also one renamed
    // with git mv. An aspect's page is not one (what it lists is the aspect's, whatever the names), and an aspect file
    // listed on a page does not make it the page of the folder's other files. Per page: family key → files it lists.
    const holds = pages
      .filter((p) => !p.error && p.data?.aspect === undefined && p.data?.aspects === undefined)
      .map((p) => {
        const keys = new Map<string, number>();
        for (const f of listedFiles(p.data)) {
          const k = familyOf(f, named).key;
          keys.set(k, (keys.get(k) ?? 0) + 1);
        }
        return { path: p.path, keys };
      })
      .filter((x) => x.keys.size);
    for (const [name, fam] of shippedFamilies(uncoveredShipped(projectRoot, pages, list), aspects, sourceOf)) {
      // an aspect's files go to the page that covers the aspect: assets/<aspect>.md, else the page whose frontmatter names it
      const own = `${ASSET_DIR}/${name}.md`;
      // (fam.aspect! inside the callback: the fam.aspect test that opens the line proves it)
      const claimed = fam.aspect && !pages.some((p) => p.path === own) ? pages.find((p) => !p.error && [p.data?.aspect, p.data?.aspects].flat().map(String).includes(fam.aspect!)) : null;
      // the page with the most files of the family (its own name first on a tie), not one that lists a single stray
      const held = (x: (typeof holds)[number]) => [...fam.keys].reduce((n, k) => n + (x.keys.get(k) ?? 0), 0);
      const kin = fam.aspect ? [] : holds.filter((x) => held(x) > 0).sort((a, b) => held(b) - held(a) || +(b.path === own) - +(a.path === own)).map((x) => x.path);
      const rel = claimed?.path ?? kin[0] ?? own;
      const where = [...new Set(fam.files.map((f) => `${path.posix.dirname(f)}/`))].join(', ');
      try {
        const r = writeFilesPage({ root: projectRoot, wikiRoot, rel, entries: [...fam.files].sort(), records, shipped, aspect: fam.aspect, now });
        // what the sync added, and what the page lists now: a page that listed files before lists more than were added
        if (r?.changed) out.change(r.rel, r.created ? `draft page listing ${count(r.listed, 'shipped file')} in ${where} from their records: fill its TODO(pixelriver) lines, then set status: stable${prunedText(r)}` : r.added ? `added ${count(r.added, 'shipped file')} in ${where} from their records; it lists ${r.listed} now${prunedText(r)}` : `lists ${count(r.listed, 'shipped file')} in ${where} from their records${prunedText(r)}`);
      } catch (err) {
        out.notes.push(`${rel}: ${String(errorMessage(err) ?? err).slice(0, 200)}`);
      }
    }
  }
  // (4) every page's files block, from the records as they are now
  for (const p of assetPagesNow()) {
    if (p.error || p.data?.pixelriver_files === undefined) continue;
    try {
      const r = writeFilesPage({ root: projectRoot, wikiRoot, rel: p.path, records, shipped, create: false, now });
      if (r?.changed) out.change(r.rel, `files block rewritten from the provenance records${prunedText(r)}`);
    } catch (err) {
      out.notes.push(`${p.path}: ${String(errorMessage(err) ?? err).slice(0, 200)}`);
    }
  }
}

/**
 * Made-up generated.at stamps: a stamp later than now becomes the file's last write; a committed stamp later than
 * the commit that wrote it becomes that commit's time. Only that one value is replaced.
 */
function syncStamps(projectRoot: string, wikiRoot: string, out: SyncOut, now: Date) {
  const pages = loadBundle(wikiRoot);
  const times = wikiStampTimes(wikiRoot, projectRoot, pages);
  for (const page of pages) {
    if (page.error) continue;
    const at = page.data?.generated && typeof page.data.generated === 'object' ? page.data.generated.at : undefined;
    if (!isIsoDateTime(at)) continue;
    const ms = Date.parse(at);
    let to = null;
    let why = '';
    if (ms > now.getTime() + FUTURE_SLACK_MS) {
      const written = mtimeOf(path.join(wikiRoot, ...page.path.split('/')));
      to = Math.min(now.getTime(), isFiniteNumber(written) ? written : now.getTime());
      why = 'it was later than now; now the time the file was last written';
    } else {
      const c = times?.get(page.path);
      if (isFiniteNumber(c) && ms > c + FUTURE_SLACK_MS) {
        to = c;
        why = 'it was later than the commit that wrote it; now that commit\'s time';
      }
    }
    if (to === null) continue;
    const value = isoDateTime(new Date(to));
    const p = readPage(wikiRoot, page.path);
    const lines = p.text.split('\n');
    const i = lineOfKey(p.text, 'generated', 'at') - 1;
    if (i < 0 || !lines[i]?.includes(at)) {
      out.notes.push(`${page.path}: generated.at ${at} could not be found on one line to replace: set it to ${value} by hand`);
      continue;
    }
    lines[i] = lines[i].replace(at, value);
    writePage(p, lines.join('\n'));
    out.change(page.path, `generated.at ${at} → ${value} (${why})`);
  }
}

/**
 * `pixelriver wiki sync`: regenerate the records the data already holds. `only` picks parts (scenarios, assets, stamps).
 * Returns `{ wiki, changes: [{ page, what }], notes }`; the indexes are rebuilt when a page changed.
 */
export async function syncWiki(projectRoot: string, { only = null, now = new Date(), env = process.env }: { only?: string[] | null; now?: Date; env?: Readonly<Record<string, string | undefined>> } = {}) {
  let project;
  try {
    project = readProject(projectRoot);
  } catch (err) {
    // readProject (project-root.mts) throws an Error saying how to fix the file
    throw new CliError((err as Error).message, 1);
  }
  const wikiRoot = wikiRootFor(projectRoot, project);
  if (!existsSync(wikiRoot)) throw new CliError(`No PixelRiver wiki at ${wikiRoot}: run "pixelriver init" first`, 1);
  const parts = only ?? SYNC_PARTS;
  const byPage = new Map();
  const out: SyncOut = {
    notes: [],
    change(page, what) {
      byPage.set(page, [...(byPage.get(page) ?? []), what]);
    },
  };
  if (parts.includes('scenarios')) syncScenarios(projectRoot, wikiRoot, out);
  if (parts.includes('assets')) await syncAssets(projectRoot, wikiRoot, project, out, { now, env });
  if (parts.includes('stamps')) syncStamps(projectRoot, wikiRoot, out, now);
  if (byPage.size) buildIndexes(wikiRoot);
  return { wiki: toPosix(path.relative(projectRoot, wikiRoot)) || '.', changes: [...byPage].map(([page, what]) => ({ page, what: what.join('; ') })), notes: out.notes };
}

/**
 * After a provenance command: rewrite the bake-off and files blocks of the asset pages that exist (no page is created),
 * so a record added later shows on its page at once. Best effort: returns the pages changed, never throws. `env`: the
 * command's (syncAssets).
 */
export async function refreshAssetBlocks(projectRoot: string, env: Readonly<Record<string, string | undefined>> = process.env) {
  try {
    const project = readProject(projectRoot);
    const wikiRoot = wikiRootFor(projectRoot, project);
    if (!existsSync(path.join(wikiRoot, ASSET_DIR))) return [];
    const changed: string[] = [];
    const out: SyncOut = { notes: [], change: (page) => changed.push(page) };
    await syncAssets(projectRoot, wikiRoot, project, out, { onlyExisting: true, env });
    if (changed.length) buildIndexes(wikiRoot);
    return [...new Set(changed)];
  } catch {
    return [];
  }
}

/** Words of a page name that say nothing about which family it is. */
const GENERIC_NAME_WORDS = new Set(['asset', 'assets', 'file', 'files', 'shipped', 'page', 'pages', 'the', 'and', 'new', 'all']);
const sameWord = (a: string, b: string) => a === b || `${a}s` === b || `${b}s` === a || `${a}es` === b || `${b}es` === a;
const isFile = (file: string) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/**
 * `pixelriver wiki new assets/<name>.md`: the pages `pixelriver wiki sync` keeps (frontmatter `pixelriver_files`) that already
 * list shipped files named like the new page ("assets/workshop-backdrops.md" and backdrop-land.jpg), so the family
 * would get a second page; a sync page that lists a whole folder claims every file in it. One warning per such page.
 * @param rel the new page, bundle-relative
 */
export function assetNewWarnings(projectRoot: string, wikiRoot: string, rel: string | string[]): string[] {
  const news = (Array.isArray(rel) ? rel : [rel]).map(String).filter((r) => r.startsWith(`${ASSET_DIR}/`));
  const wanted = news.map((r) => ({ rel: r, words: nameWords(r).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !GENERIC_NAME_WORDS.has(w)) })).filter((x) => x.words.length);
  if (!wanted.length) return [];
  let records = new Map();
  try {
    records = new Map(readAllAssetMeta(projectRoot).filter((r) => typeof r?.asset === 'string').map((r) => [r.asset, r]));
  } catch {
    records = new Map();
  }
  // the sync pages and the files each lists, read once for every new page
  const syncPages = [];
  for (const page of loadBundle(wikiRoot)) {
    if (page.error || news.includes(page.path) || !page.path.startsWith(`${ASSET_DIR}/`) || page.data?.pixelriver_files === undefined) continue;
    const raw = Array.isArray(page.data.pixelriver_files) ? page.data.pixelriver_files : [page.data.pixelriver_files];
    const entries = raw.map((e) => String(e).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')).filter((e) => e && !e.split('/').includes('..'));
    const listed = new Set(recordsUnder(projectRoot, records, entries).map((x) => x.asset));
    for (const e of entries) if (isFile(path.join(projectRoot, ...e.split('/')))) listed.add(e);
    syncPages.push({ path: page.path, entries, listed: [...listed] });
  }
  const out = [];
  for (const { rel: target, words } of wanted) {
    for (const page of syncPages) {
      const hits = page.listed.filter((f) => nameWords(f).some((w) => words.some((x) => sameWord(w, x)))).sort();
      if (!hits.length) continue;
      const folders = page.entries.filter((e) => hits.some((f) => f.startsWith(`${e}/`)));
      const claim = folders.length ? `; it lists the folder ${folders.map((f) => `${f}/`).join(', ')}, which claims every file in it: list the files that belong there instead` : '';
      out.push(`${page.path} (kept by pixelriver wiki sync) already lists ${hits.slice(0, 4).join(', ')}${hits.length > 4 ? ` and ${hits.length - 4} more` : ''}${claim}: keep one page per asset family: write this family's notes on that page (or rename it with git mv and fix its links), or remove ${target} again`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// pixelriver wiki note final

/**
 * The build clock: `start` (pixelriver/project.json `budget.startedAt`, the time `pixelriver budget` counts from, else `created`),
 * `end` (`budget.doneAt`, written by `pixelriver project set stage=done`, else `now`), the budget in hours (`budget.hours`),
 * minutes not counted (`budget.pausedMinutes`: halts, by reason in `budget.pauses`) and the minutes elapsed from start
 * to end, counted as the budget clock counts them (budget.mts budgetClock: whole minutes, rounded down), so the note
 * says the minute `pixelriver project set stage=done` printed.
 */
export function buildClock(project: Record<string, any>, now: Date = new Date()) {
  const b = project?.budget && typeof project.budget === 'object' && !Array.isArray(project.budget) ? project.budget : {};
  const iso = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v));
  // budget.start / budget.started: spellings an agent may have written by hand before `pixelriver project set` checked them
  const start = [b.startedAt, b.start, b.started, project?.created].find(iso) ?? null;
  const doneAt = iso(b.doneAt) && start && Date.parse(b.doneAt) >= Date.parse(start) ? b.doneAt : null;
  const endMs = doneAt ? Date.parse(doneAt) : now.getTime();
  const hours = Number(b.hours);
  const paused = Number(b.pausedMinutes ?? b.paused_minutes ?? 0);
  const pausedRaw = Number.isFinite(paused) && paused > 0 ? paused : 0;
  const pausedMin = Math.round(pausedRaw);
  const elapsedMin = start ? Math.max(0, Math.floor((endMs - Date.parse(start)) / 60_000 - pausedRaw)) : null;
  return { start, end: doneAt ?? isoDateTime(now), hours: Number.isFinite(hours) && hours > 0 ? hours : null, pausedMin, elapsedMin };
}

const hm = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);
/** "1,078 min". */
const minText = (min: number) => `${String(Math.round(min)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} min`;

/** The words a `budget.pauses` reason reads as in the final note (any other reason is shown as written). */
const PAUSE_LABELS: Readonly<Record<string, string>> = Object.freeze({ 'usage-window': 'usage-window halt' });

/**
 * "1,186 min paused (108 min usage-window halt, 1,078 min network outage)": `budget.pausedMinutes` by the reasons
 * `pixelriver budget pause --reason` recorded in `budget.pauses` (the rest "with no reason recorded"); just "30 min paused"
 * when none is recorded, or when the reasons add up to more than the total (a hand edit).
 */
function pausedText(project: ReturnType<typeof readProject> | null, total: number) {
  const list = Array.isArray(project?.budget?.pauses) ? project.budget.pauses : [];
  const by = new Map();
  for (const p of list) {
    const min = Number(p?.minutes);
    const reason = typeof p?.reason === 'string' ? p.reason.replace(/\s+/g, ' ').trim() : '';
    if (!Number.isFinite(min) || min <= 0 || !reason) continue;
    const label = Object.hasOwn(PAUSE_LABELS, reason) ? PAUSE_LABELS[reason] : clipText(cell(reason, 200), 60);
    by.set(label, (by.get(label) ?? 0) + min);
  }
  const recorded = [...by.values()].reduce((a, b) => a + b, 0);
  if (!by.size || recorded > total + 1) return `${minText(total)} paused`;
  const parts = [...by].map(([label, min]) => `${minText(min)} ${label}`);
  if (total - recorded >= 1) parts.push(`${minText(total - recorded)} with no reason recorded`);
  return `${minText(total)} paused (${parts.join(', ')})`;
}

function buildTimeLine(project: ReturnType<typeof readProject>, now: Date) {
  const c = buildClock(project, now);
  if (!c.start) return 'start time unknown (pixelriver/project.json has no created time): write it here';
  const paused = c.pausedMin ? `, not counting ${pausedText(project, c.pausedMin)}` : '';
  // elapsedMin! below: buildClock gives a null elapsedMin only with a null start, which returned above
  const budget = c.hours === null ? '' : c.elapsedMin! <= c.hours * 60 ? ` (within the ${c.hours}-hour budget)` : ` (${hm(c.elapsedMin! - c.hours * 60)} past the ${c.hours}-hour budget)`;
  // both ends in one offset (UTC), whatever offset the start was written in
  const utc = (t: string) => isoDateTime(new Date(Date.parse(t)));
  return `${hm(c.elapsedMin!)} from ${utc(c.start)} to ${utc(c.end)}${budget}${paused}`;
}

/** A milestone title without the schedule's "(by 1:15)" label, alone or inside other words in brackets. */
const withoutSchedule = (title: unknown) =>
  String(title)
    .replace(/\s*\(\s*by\s+\d{1,2}:[0-5]\d\s*\)/gi, '')
    .replace(/\s*[,;]\s*by\s+\d{1,2}:[0-5]\d(?=\s*\))/gi, '')
    .replace(/\(\s*by\s+\d{1,2}:[0-5]\d\s*[,;]\s*/gi, '(')
    .replace(/\s{2,}/g, ' ')
    .trim();

/** A list item's text as the end of a sentence: one full stop, never after "…", "." or a trailing ";". */
const sentenceEnd = (s: unknown) => {
  const t = String(s).replace(/[\s,;:]+$/, '');
  return /[.!?…]$/.test(t) ? t : `${t}.`;
};

/** "M1 Playable loop (6 of 6 tasks), M2 …" from plan.md, and the content roster's counts. */
function whatIsIn(pages: BundlePage[]) {
  const out = [];
  const plan = pages.find((p) => p.path === 'plan.md' && !p.error);
  if (plan) {
    const items = checklistItems(plan, null);
    const heads: Array<{ n: number; title: string }> = [];
    fenceBlanked(plan.body).forEach((l) => {
      const h = HEADING_RE.exec(l);
      const m = h ? /^m(\d{1,2})\b\s*[:.—–-]?\s*(.*)$/i.exec(h[2].replace(/[*_`]/g, '').trim()) : null;
      if (m) heads.push({ n: Number(m[1]), title: withoutSchedule(m[2]) });
    });
    const ms = heads.map((h) => {
      const mine = items.filter((it) => it.milestone === h.n);
      const done = mine.filter((it) => it.ticked).length;
      return `M${h.n}${h.title ? ` ${h.title}` : ''}${mine.length ? ` (${done} of ${mine.length} tasks)` : ''}`;
    });
    if (ms.length) out.push(ms.join(', '));
  }
  const prog = pages.find((p) => p.path === 'design/progression.md' && !p.error);
  const roster = prog ? contentRoster(prog.body) : null;
  if (roster?.length) out.push(`content: ${roster.map((r) => `${r.count} ${r.kind}`).join(', ')}`);
  return out.length ? out.join('; ') : 'see plan.md (no milestones or content roster to read)';
}

/**
 * The plan's own closing tasks (the final note or report, stage=done, the done audit): always open while the note is
 * drafted, so they are no known gaps. A failed audit shows through its own Result line.
 */
const FINISHING_TASK_RE = /\bfinal\s+(?:note|report)\b|\bstage\s*(?:=|:|to)\s*`?\s*done\b/i;
/** The plan's done-audit task: no gap once the audit has a Result line (a failed one is its own gap below). */
const AUDIT_TASK_RE = /\bdone[- ]audit\b/i;
/** Most items left open the note names one by one. */
const MAX_LEFT_OPEN = 8;

/**
 * Known gaps from the records: no critic round, critic dimensions left below the bar, items left open, the done audit's
 * own gaps. Text is cut at word ends with "…", never mid-word.
 */
/**
 * What the last target check leaves (a complete check too: its weighted score passes over a weak target), or null with
 * nothing below: the weighted score under an aim not met, the targets not scored, and each one under the aim's floor
 * in the picture's own words, its score and what is off.
 */
function targetGaps(projectRoot: string): string | null {
  const read = readTargets(projectRoot);
  if (!read.ok) return 'pixelriver/targets/game-targets.json does not read, so what is left of the picture is not known';
  const c = checkTargets(read.data);
  if (!c.accepted) return null;
  const parts = [];
  const lowNote = (t: { own: boolean; gap: string }) => {
    const note = [t.own ? OWN_CHOICE : '', t.gap ? clipText(plain(t.gap), 80) : ''].filter(Boolean).join('; ');
    return note ? ` (${note})` : '';
  };
  if (!c.aim.met) parts.push(`${c.weighted.toFixed(1)} of 10, the aim not met (${aimText(c.aim)})`);
  if (c.unscored.length) parts.push(`${count(c.unscored.length, 'target')} never scored`);
  if (c.below.length) parts.push(`still below ${c.aim.floor.toFixed(1)}: ${c.below.slice(0, MAX_LEFT_OPEN).map((t) => `"${clipText(plain(t.statement), 80)}" ${t.score.toFixed(1)}${lowNote(t)}`).join(', ')}${c.below.length > MAX_LEFT_OPEN ? ` and ${c.below.length - MAX_LEFT_OPEN} more` : ''}`);
  return parts.length ? `the look against the locked pictures: ${parts.join('; ')} (pixelriver targets check)` : null;
}

function knownGaps(projectRoot: string, pages: BundlePage[], project: ReturnType<typeof readProject> | null, now = new Date(), scores: ReturnType<typeof lastCriticScores> = null) {
  const gaps = [];
  const juice = pages.find((p) => p.path === 'polish/juice.md' && !p.error);
  const log = juice ? criticLog(juice.body) : null;
  // a look check made while the game was being built judged no finished game
  const looks = log?.rounds.filter((r) => isLookRound(projectRoot, r)).length ?? 0;
  if (!log?.na && (log?.rounds.length ?? 0) === looks) {
    // under a budget, say whether the time allowed one (budget.mts nextCriticRound)
    const r = budgetReport(project, { now, criticRounds: 0 });
    const only = looks ? `, only ${count(looks, 'look check')} made while building` : '';
    gaps.push(r.set && r.critic && !r.critic.fits ? `no critic round${only} (the time budget allowed none: ${r.critic.why})` : `no critic round logged${only} (polish/juice.md ## Critic pass)`);
  }
  if (log?.rounds?.length) {
    const rawBar = Number(project?.critic?.bar);
    const bar = Math.max(CRITIC_BAR, Number.isFinite(rawBar) ? rawBar : 0, isFiniteNumber(log.bar) ? log.bar : 0);
    const low = [];
    const names = new Map();
    for (const r of log.rounds) for (const [k, v] of r.scores) names.set(k, v.name);
    for (const dim of names.keys()) {
      // names holds only dimensions some round's scores has, so the filter keeps a round, and its scores has dim
      const r = log.rounds.filter((x) => x.scores.has(dim)).at(-1)!;
      const s = r.scores.get(dim)!;
      // a dimension the brief caps is met at its cap: named with the user's words
      const cap = scores?.rows.find((x) => x.dim === dim)?.capped ?? null;
      if (s.score < bar) low.push(`${s.name} ${s.score}${cap !== null ? ` (capped by the brief: "${clipText(cap, 60)}")` : ''}`);
    }
    if (low.length) gaps.push(`after ${count(log.rounds.length, 'critic round')}, below the bar (${bar}): ${low.join(', ')} (polish/juice.md ## Critic pass)`);
  }
  const look = targetGaps(projectRoot);
  if (look) gaps.push(look);
  const verificationPage = pages.find((p) => p.path === 'tech/verification.md' && !p.error);
  const audited = Boolean(verificationPage && auditRecord(verificationPage.body).result);
  const leftOpen = [];
  for (const { path: rel, section } of CHECKLIST_PAGES) {
    const page = pages.find((p) => p.path === rel && !p.error);
    if (!page) continue;
    const items = checklistItems(page, section).filter((it) => !FINISHING_TASK_RE.test(it.text) && !(audited && AUDIT_TASK_RE.test(it.text)));
    const covered = bulkOpenCover(page, { budgetSet: Boolean(budgetOf(project)) });
    const bulk = items.filter((it) => !it.ticked && !OPEN_OK_RE.test(it.text) && covered(it.line));
    if (bulk.length) {
      const reason = fenceBlanked(page.text).map((l) => /left open(?:\*\*|__)?\s*:\s*(.*)$/i.exec(l)).find((m) => m && !CHECKBOX_RE.test(m.input))?.[1]?.trim();
      gaps.push(`${rel}: ${count(bulk.length, 'item')} left open${reason ? ` (${clipText(stripGapLead(reason.replace(/[*_]/g, '')), 120)})` : ''}`);
    }
    for (const it of items) {
      const m = LEFT_OPEN_RE.exec(it.text);
      if (!it.ticked && m) leftOpen.push({ rel, text: `${rel}: ${clipText(it.text.slice(0, m.index).replace(/\s*[—–-]+\s*$/, ''), 80)} (left open: ${clipText(stripGapLead(m[3]), 100)})` });
    }
    const unticked = items.filter((it) => !it.ticked && !OPEN_OK_RE.test(it.text) && !covered(it.line));
    if (unticked.length) gaps.push(`${rel}: ${count(unticked.length, 'unticked item')} (first: ${clipText(unticked[0].text, 80)})`);
  }
  gaps.push(...leftOpen.slice(0, MAX_LEFT_OPEN).map((x) => x.text));
  if (leftOpen.length > MAX_LEFT_OPEN) {
    const rest = leftOpen.slice(MAX_LEFT_OPEN);
    gaps.push(`and ${rest.length} more left open on ${[...new Set(rest.map((x) => x.rel))].join(', ')}`);
  }
  const verification = pages.find((p) => p.path === 'tech/verification.md' && !p.error);
  if (verification) {
    const sec = sectionOf(verification.body, /^done audit\b/i, { inline: true });
    for (const l of sec?.lines ?? []) {
      // the template's hint ("Not run yet (Finishing 7…) … known gaps on a Known gaps: line") and comments are no gaps
      if (HEADING_RE.test(l) || !/known gaps?\b/i.test(l) || /^\s*(?:[-*+]\s+)?(?:\*\*|__)?not run yet\b/i.test(l) || /^\s*<!--/.test(l) || /TODO\(pixelriver\)/.test(l)) continue;
      const t = l.replace(LIST_ITEM_RE, '').replace(/[*_]/g, '').trim();
      if (t && !/^known gaps?\s*:?\s*(?:none|-)?\.?$/i.test(t)) gaps.push(`done audit: ${clipText(t, 200).replace(/[\s,;:]+$/, '')}`);
    }
  }
  // what keeps the done audit from standing: what stage=done was refused for, or what the owner accepted
  const stage = project?.stage;
  if (stage === 'finishing' || stage === 'done') gaps.push(...doneAuditGaps(projectRoot, verification ?? null, { finished: stage === 'done' }).map((g) => g.what));
  return gaps.length ? gaps.join('; ') : 'none recorded';
}

/**
 * Dollar figures in cents ("~$1.413274" → "~$1.41"); a figure below a cent reads "under $0.01".
 */
export function roundMoney(text: string) {
  return String(text ?? '').replace(/(~?)\$(\d+\.\d{3,})/g, (_, approx, v) => {
    const n = Number(v);
    return n > 0 && n < 0.005 ? 'under $0.01' : `${approx}$${n.toFixed(2)}`;
  });
}

/** The Build time item of the note, as `pixelriver wiki note final` writes it. */
const buildTimeItem = (project: ReturnType<typeof readProject>, now: Date) => `- **Build time:** ${buildTimeLine(project, now)}.`;

/** Markdown emphasis, footnote marks and code ticks out of a line, for plain words. */
const plain = (s: unknown) =>
  String(s ?? '')
    .replace(/\[\^[^\]]*\]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
/** "7" or "7.5", never "7.50". */
const scoreText = (n: number) => String(Math.round(n * 10) / 10);
/** A list of names as "a, b and c". */
const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** "Changes built: …" under a critic round: what was built after the round was rated (the next round would rate it). */
const BUILT_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?changes built(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*)$/i;

/**
 * The last critic round, every one of the 13 dimensions under its display name: `{ round, rounds, bar, rows: [{ dim,
 * label, score, from, capped }], below: rows under the bar or not scored, waived: capped rows under the bar, built: the
 * "Changes built:" lines under the round }`, or null when no round is logged. As lint reads it
 * (wiki.mts criticReading): a scoped extra round's left-out dimensions at their last earlier score (`from` that
 * round), and a dimension the brief caps (`capped`: the user's words) met at its cap.
 */
function lastCriticScores(pages: BundlePage[], project: ReturnType<typeof readProject> | null, projectRoot: string | null) {
  const juice = pages.find((p) => p.path === 'polish/juice.md' && !p.error);
  const log = juice ? criticLog(juice.body) : null;
  const r = log?.rounds?.at(-1);
  if (!r) return null;
  const bar = criticBarOf(project, log);
  const { capped, scoped } = criticReading(projectRoot, project, log);
  const own = roundScores(log, r, scoped);
  const rows = CRITIC_DIMENSIONS.map((dim) => ({ dim, label: dimLabel(dim), score: own.get(dim)?.score ?? null, from: own.get(dim)?.from ?? null, capped: capped.get(dim) ?? null }));
  // the round's own lines: from its heading to the next heading of the same or a higher level
  // juice! and log! below: r, set above, is read from log, which is null without juice
  const lines = fenceBlanked(juice!.body);
  const level = HEADING_RE.exec(lines[r.line] ?? '')?.[1].length ?? 3;
  const built = [];
  for (let i = r.line + 1; i < lines.length; i++) {
    const h = HEADING_RE.exec(lines[i]);
    if (h && h[1].length <= level) break;
    const m = BUILT_RE.exec(lines[i]);
    if (m) built.push(plain(m[1]));
  }
  const under = (x: (typeof rows)[number]) => x.score === null || x.score < bar;
  return { round: r.n, rounds: log!.rounds.length, bar, rows, below: rows.filter((x) => under(x) && x.capped === null), waived: rows.filter((x) => under(x) && x.capped !== null).map((x) => ({ dim: x.dim, score: x.score, quote: x.capped! })), built };
}

/** "below the bar: Controls & feel 7, Audio 6; 2 not scored", "every critic dimension at the bar (8+)", or no round. */
function belowText(scores: ReturnType<typeof lastCriticScores>) {
  if (!scores) return 'no critic round was logged';
  if (!scores.below.length) return `every critic dimension at the bar (${scores.bar}+)${waivedText(scores)}`;
  const low = scores.below.filter((x) => x.score !== null).map((x) => `${x.label} ${scoreText(x.score!)}`);
  const unscored = scores.below.filter((x) => x.score === null);
  const rest = unscored.length === 1 ? `${unscored[0].label} not scored` : unscored.length ? `${unscored.length} not scored` : '';
  return `below the bar: ${[low.join(', '), rest].filter(Boolean).join('; ')}${waivedText(scores)}`;
}

/**
 * The openings of the note's first line as `headline` writes it; `--refresh-time` rewrites a line that still opens so
 * (one the builder reworded is theirs); "Finished …" is how an older PixelRiver opened it.
 */
const HEADLINE_RE = /^(?:Finished (?:\d+ min early|at \d+ of \d+ min) \(|Done(?: at \d+ of \d+ min \(|;)|Not done yet \(stage: )/;

/**
 * The note's first line, its minutes the Build time line's (budget.doneAt, or now while the clock runs): where the
 * build stands on its budget, then the critic's verdict.
 */
function headline(project: ReturnType<typeof readProject>, pages: BundlePage[], now: Date, scores: ReturnType<typeof lastCriticScores>, projectRoot: string | null) {
  const report = budgetReport(project, { now, ...budgetFacts(pages, project, projectRoot) });
  const c = report.set ? report.clock : null;
  const verdict = belowText(scores);
  const done = project?.stage === 'done';
  // the Build time line's minutes (rounded the same way), so the two lines agree
  const used = c?.known ? (buildClock(project, now).elapsedMin ?? c.elapsed) : null;
  const stage = typeof project?.stage === 'string' ? project.stage : null;
  const head = done ? 'Done' : `Not done yet (stage: ${stage ?? 'not set'})`;
  if (c?.known) return `${head} at ${used} of ${c.total} min (${used! <= c.total ? 'within' : 'past'} the ${report.hours}-hour budget); ${verdict}.`;
  return `${head}; ${verdict}.`;
}

/** A JSON file's value (a byte-order mark from a Windows editor skipped); throws when it is missing or not JSON. */
function readJsonFile(file: string) {
  const text = readFileSync(file, 'utf8');
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}

/** The game's dev command from package.json scripts: "npm run dev", "npm start", or null. */
export function devCommand(projectRoot: string) {
  try {
    const pkg = readJsonFile(path.join(projectRoot, 'package.json'));
    if (typeof pkg?.scripts?.dev === 'string') return 'npm run dev';
    if (typeof pkg?.scripts?.start === 'string') return 'npm start';
  } catch {
    // no package.json, or not JSON
  }
  return null;
}

/** "npm run dev:lan" when package.json has that script (the starters' dev server on the local network), else null. */
export function lanCommand(projectRoot: string): string | null {
  try {
    const pkg: unknown = readJsonFile(path.join(projectRoot, 'package.json'));
    const scripts = pkg && typeof pkg === 'object' && 'scripts' in pkg ? pkg.scripts : null;
    if (scripts && typeof scripts === 'object' && 'dev:lan' in scripts && typeof scripts['dev:lan'] === 'string') return 'npm run dev:lan';
  } catch {
    // no package.json, or not JSON
  }
  return null;
}

const validPort = (v: unknown) => (isInt(v) && v >= 1 && v <= 65535 ? v : null);

/** The .claude/launch.json configurations (name, port), or []. */
function launchConfigs(projectRoot: string): Array<{ name: string | null; port: number | null }> {
  try {
    const cfg = readJsonFile(path.join(projectRoot, '.claude', 'launch.json'));
    return (Array.isArray(cfg?.configurations) ? cfg.configurations : []).filter((c: unknown) => c && typeof c === 'object').map((c: Record<string, unknown>) => ({ name: typeof c.name === 'string' ? c.name : null, port: validPort(c.port) }));
  } catch {
    return [];
  }
}

/** Whether something accepts connections on localhost:`port` (IPv4, then IPv6), within `timeoutMs` each. */
export async function portOpen(port: number, timeoutMs = 500) {
  const { connect } = await import('node:net');
  const one = (host: string) =>
    new Promise<boolean>((resolve) => {
      const sock = connect({ host, port });
      const done = (ok: boolean) => {
        sock.destroy();
        resolve(ok);
      };
      sock.setTimeout(timeoutMs, () => done(false));
      sock.once('connect', () => done(true));
      sock.once('error', () => done(false));
    });
  return (await one('127.0.0.1')) || (await one('::1'));
}

/**
 * What the owner runs to play where the agent cannot leave the server running: "`npm run dev` in <folder>, then <URL>
 * (if it already answers, just open it)"; without a "dev" script, the start command tech/stack.md names.
 */
function ownerStart(projectRoot: string, dev: string | null, url: string | null) {
  const cmd = dev ? `\`${dev}\`` : 'the start command tech/stack.md names (package.json has no "dev" script)';
  return `${cmd} in ${projectRoot}, then ${url ? `${url} (if it already answers, just open it)` : 'the address it prints'}`;
}

/**
 * Where the owner plays the game and how it starts: the port (pixelriver/project.json `port`, else the
 * .claude/launch.json one), its URL, whether it answers now, the dev command and, when it is not running, `how` to
 * start it: the host's preview tool where the host card declares one (`preview`, a sentence) or the host is the Claude
 * desktop app (a sentence naming .claude/launch.json only when a configuration there has the port), otherwise the dev
 * command as a background command; then the URL. With `endsWithRun` (backgroundEndsWithRun), `how` says not to start
 * it and to give the owner the command and the URL instead.
 */
export async function gameLaunch(projectRoot: string, { probe = portOpen, host = null, endsWithRun = false }: { probe?: (port: number) => Promise<boolean>; host?: { host?: string; card?: Record<string, any> } | null; endsWithRun?: boolean } = {}) {
  const project = readProject(projectRoot);
  const configs = launchConfigs(projectRoot);
  const port = validPort(project?.port) ?? configs.find((c) => c.port)?.port ?? null;
  const url = port ? `http://localhost:${port}/` : null;
  let running = false;
  if (port) {
    try {
      running = Boolean(await probe(port));
    } catch {
      running = false;
    }
  }
  const dev = devCommand(projectRoot);
  const config = configs.find((c) => c.port === port && c.name)?.name ?? null;
  let how = null;
  if (!running && endsWithRun) {
    how = `this run's background shells end with it (Claude Code -p or the Agent SDK), so do not start the server: give the owner ${ownerStart(projectRoot, dev, url)}`;
  } else if (!running) {
    const background = dev ? `run \`${dev}\` as a background command (do not wait for it to exit)` : 'start the dev server as a background command (package.json has no "dev" script: tech/stack.md says how the game runs)';
    const card = host?.card?.preview;
    let preview = typeof card === 'string' && card.trim() ? card.trim() : typeof card?.how === 'string' ? card.how.trim() : host?.host === 'claude-desktop' && config ? `start the preview from .claude/launch.json ("${config}") with the host's preview tool` : null;
    // a card's sentence that names .claude/launch.json gets the configuration's name, as the built-in rule says it; with
    // no configuration for the port (no launch.json, as on an onboarded game, or another port) it is not offered at all
    if (preview?.includes('.claude/launch.json') && !config) preview = null;
    if (preview && config && !preview.includes(`"${config}"`)) preview = preview.replace('.claude/launch.json', `.claude/launch.json ("${config}")`);
    const then = url ? `, then open ${url} to check it loads` : ': no dev port is recorded (pixelriver/project.json port), so read the address the server prints';
    how = preview ? `${preview}; if that is not available, ${background}${then}` : `${background}${then}`;
  }
  return { port, url, running, dev, config, how, endsWithRun };
}

/** The design/controls.md input map as plain lines: "Move: WASD / Arrows; gamepad Left stick / D-pad; touch …". */
function controlsText(pages: BundlePage[]) {
  const page = pages.find((p) => p.path === 'design/controls.md' && !p.error);
  if (!page) return null;
  const lines = fenceBlanked(page.body);
  const start = lines.findIndex((l) => /^#{2,}\s+input map\b/i.test(l));
  if (start < 0) return null;
  const rows = [];
  let header = null;
  for (let i = start + 1; i < lines.length && !HEADING_RE.test(lines[i]); i++) {
    const l = lines[i].trim();
    if (!l.startsWith('|')) {
      if (header && l) break;
      continue;
    }
    const cells = l.replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => plain(c));
    if (cells.every((c) => !c || /^:?-+:?$/.test(c))) continue;
    if (!header) {
      header = cells.map((c) => c.toLowerCase());
      continue;
    }
    if (!cells[0] || cells.some((c) => /TODO \(pixelriver\)|TODO\(pixelriver\)/.test(c))) continue;
    const parts: string[] = [];
    header.forEach((h, k) => {
      const v = cells[k];
      if (k === 0 || !v || v === '—' || v === '-' || /^n\/a\b/i.test(v)) return;
      parts.push(k === 1 ? v : `${h} ${v}`);
    });
    if (parts.length) rows.push(`${cells[0]}: ${parts.join(', ')}`);
  }
  if (!rows.length) return null;
  const shown = rows.slice(0, 10);
  return `${shown.join('; ')}${rows.length > shown.length ? `; and ${rows.length - shown.length} more (design/controls.md)` : ''}`;
}

/** Plan, polish and progression tasks marked "(user judgment)": taste calls only the owner makes. */
function judgmentItems(pages: BundlePage[]) {
  const out = [];
  for (const { path: rel, section } of CHECKLIST_PAGES) {
    const page = pages.find((p) => p.path === rel && !p.error);
    if (!page) continue;
    for (const it of checklistItems(page, section)) {
      if (/\(user judgment\)/i.test(it.text)) out.push(`${rel}: ${clipText(plain(claimOf(it.text).replace(/\(user judgment\)/i, '')), 120)}`);
    }
  }
  return out;
}

/** The overrides the records hold: budget changes with the user's words (budget.approvals). */
function overridesText(project: ReturnType<typeof readProject> | null) {
  const out = [];
  for (const a of approvalsOf(project)) {
    if (typeof a.key !== 'string') continue;
    const from = a.was !== undefined ? ` (was ${a.was})` : a.default !== undefined ? ` (default ${a.default})` : '';
    const words = typeof a.userApproved === 'string' && a.userApproved.trim() ? ` with the user's words "${clipText(plain(a.userApproved), 100)}"` : '';
    out.push(`budget.${a.key} set to ${a.value}${from}${words}`);
  }
  return out;
}

/** What happened after the game first stood at done: reopens (budget.pauses "idle after done") and requests after done. */
function afterDoneText(projectRoot: string, project: ReturnType<typeof readProject> | null) {
  const out = [];
  const reopens = (Array.isArray(project?.budget?.pauses) ? project.budget.pauses : []).filter((p: unknown) => field(p, 'reason') === IDLE_AFTER_DONE && Number.isFinite(Number(field(p, 'minutes'))));
  if (reopens.length) out.push(`reopened ${count(reopens.length, 'time')} after done (${minText(reopens.reduce((n: number, p: Record<string, unknown>) => n + Number(p.minutes), 0))} standing at done left out of the clock)`);
  const asks = requestBlocks(readBrief(projectRoot) ?? '').filter((b) => /\bafter done\b|^request\s+after\b/i.test(b.heading));
  if (asks.length) out.push(`${count(asks.length, 'request')} made after done (pixelriver/sources/brief.md: ${andList(asks.slice(0, 3).map((b) => `"${clipText(plain(b.heading), 70)}"`))}${asks.length > 3 ? ' and more' : ''})`);
  return out;
}

/** The usage readings `pixelriver statusline` records from the host's status data (.pixelriver/usage.json), or null. */
export const USAGE_FILE = path.join('.pixelriver', 'usage.json');

/**
 * Claude usage as a share of the weekly limit over the build, from the first and last readings of the 7-day
 * window `pixelriver statusline` recorded; null when none was readable (the host gave no rate limits).
 */
export function usageText(projectRoot: string) {
  let u;
  try {
    u = JSON.parse(readFileSync(path.join(projectRoot, USAGE_FILE), 'utf8'));
  } catch {
    return null;
  }
  const ok = (r: unknown) => r && Number.isFinite(field(r, 'weekPct')) && isIsoDateTime(field(r, 'at'));
  if (!ok(u?.last)) return null;
  const last = u.last;
  const first = ok(u.first) ? u.first : last;
  // given last and first only, whose at ok() checked is a date-time string
  const at = (r: { at: string }) => `${r.at.slice(11, 16)} UTC ${r.at.slice(0, 10)}`;
  const lastText = `the 7-day limit read ${last.weekPct}% at ${at(last)}`;
  // one reading (the file starts with first = last): nothing to subtract
  if (first.at === last.at) return lastText;
  const both = `the 7-day limit read ${first.weekPct}% at ${at(first)} and ${last.weekPct}% at ${at(last)}`;
  const known = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  // with no reset time on a reading, a weekly reset in between can be neither seen nor ruled out
  if (!known(first.resetsAt) || !known(last.resetsAt)) return `${both} (the host gave no reset time, so the build's share is not known)`;
  if (first.resetsAt !== last.resetsAt) return `${lastText} (the weekly window reset during the build, so the build's share is not known)`;
  const used = Math.max(0, Math.round((last.weekPct - first.weekPct) * 10) / 10);
  return `about ${used}% of a week (${both}; other sessions in that time count too)`;
}

/**
 * The build's cost so far from the per-session totals `pixelriver statusline` recorded (.pixelriver/usage.json
 * `sessions`): "this build has used about $X at API list price, from Claude Code's status line (N sessions)". Null when
 * no session cost is recorded (the status line is not set up, or the host gives no cost): never an estimate.
 */
export function costText(projectRoot: string): string | null {
  let u: unknown;
  try {
    u = JSON.parse(readFileSync(path.join(projectRoot, USAGE_FILE), 'utf8'));
  } catch {
    return null;
  }
  const sessions = isRecord(u) && isRecord(u.sessions) ? Object.values(u.sessions) : [];
  const costs = sessions.map((s) => field(s, 'costUsd')).filter((c): c is number => isFiniteNumber(c) && c >= 0);
  if (!costs.length) return null;
  const total = costs.reduce((a, b) => a + b, 0);
  return `this build has used ${total < 0.01 ? 'less than $0.01' : `about $${total.toFixed(2)}`} at API list price, from Claude Code's status line (${count(costs.length, 'session')})`;
}

/**
 * Each row of the last full feel check (.pixelriver/feel/latest.json) whose target changed during the build, as
 * "rate jump >= 20 (was >= 2, set by agent)": its first recorded target, and "set by agent" in a hands-off build.
 */
export function feelTargetsChanged(projectRoot: string): string[] {
  let latest: unknown;
  try {
    latest = JSON.parse(readFileSync(path.join(projectRoot, FEEL_LATEST), 'utf8'));
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const r of isRecord(latest) && Array.isArray(latest.rows) ? latest.rows : []) {
    if (!isRecord(r) || typeof r.metric !== 'string' || typeof r.target !== 'string' || typeof r.targetWas !== 'string') continue;
    out.push(`${r.metric} ${r.target} (was ${r.targetWas}${r.targetBy === 'agent' ? ', set by agent' : ''})`);
  }
  return out;
}

/** How a check ran: "review 2: subagents, 3 agents (fallback: workflows not opted in)". */
function ranAsText(o: ReturnType<typeof orchestrations>[number]) {
  const mode = o.mode === 'single' ? 'single agent' : o.mode;
  const agents = Number.isInteger(o.agents) ? `, ${o.agents} agent${o.agents === 1 ? '' : 's'}` : '';
  return `${o.kind}${o.round !== null && o.round !== undefined ? ` ${o.round}` : ''}: ${mode}${agents}${o.fallbackReason ? ` (fallback: ${o.fallbackReason})` : ''}`;
}

/** Every recorded orchestration: the reviews (result.json or the page's "Ran as:" line), critic rounds and the audit. */
function orchestrations(projectRoot: string) {
  const review = reviewOrchestration({ cwd: projectRoot });
  const rest = readOrchestration(projectRoot).filter((o) => o.kind !== 'review' || !review.some((r) => r.round === o.round));
  return [...review, ...rest];
}

/** The review findings closed without a regression scenario (unscriptable, or not a defect), or []. */
function closedWithoutScenario(projectRoot: string) {
  try {
    return reviewStatus({ cwd: projectRoot, env: { PATH: '' } }).closedWithoutScenario;
  } catch {
    return [];
  }
}

/** Where the done audit's notes and records are (commands/critic.mts AUDIT_DIR) and where playtest runs go. */
const AUDIT_NOTES_DIR = path.join('.pixelriver', 'audit');
const PLAYTEST_RUNS_DIR = path.join('.pixelriver', 'playtest');
/** A run folder's name as makeRunDir stamps it (stampForPath: local time to the second; "-2" for a second run that second). */
const RUN_STAMP_RE = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-\d{1,2})?$/;
/**
 * Run stamps in an audit's notes, with the folder right before one when it has one (group 1):
 * ".pixelriver/playtest/20261203-082336/report.json", "reports 20261203-081536/081717"; a stamp under another folder
 * (.pixelriver/scenarios/, .pixelriver/perf/) is another kind of run.
 */
const CITED_RUN_RE = /(?:([\w.-]+)[\\/])?\b(\d{8})-(\d{6}(?:-\d{1,2})?)((?:\/\d{6}(?:-\d{1,2})?)+)?(?!\d)/g;
/** The auditor's last line (agents/auditor.md): "Elapsed: 4.7 of 10 min". */
const NOTES_ELAPSED_RE = /\belapsed\b\W*(\d+(?:\.\d+)?)\s*(?:min(?:utes?)?\s*)?(?:of|\/)\s*(\d+(?:\.\d+)?)\s*min/i;
/** A line that opens with a check's number ("- 6 A full run: …"): no "Elapsed:" line, whatever it says (commands/critic.mts NOTE_HEAD_RE). */
const CHECK_LINE_RE = /^\s?(?:[|>]\s*)*(?:[-*+]\s+)?(?:check\s*)?\d{1,2}(?![\d:])(?!\s+(?:of|out of|min|minutes?|seconds?|s|ms|px)\b|\s*[%/])/i;
/** The mark the lead puts on its own line in an audit's notes ("- 9 Evidence (lead): pass"; commands/critic.mts LEAD_MARK_RE). */
const LEAD_MARK_RE = /\(\s*lead\s*\)/i;
/** An overall result line in the notes: "Result: no blocker in checks 1-8", "**Result:** pass". */
const NOTES_RESULT_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?result\b[^:\n]{0,40}:/i;
/** The ledger's times are whole seconds, and a file's change time trails the write: this close to a run's ends is in it. */
const RUN_EDGE_SLACK_MS = 2000;
/** The longest time box an auditor gets (budget.mts deriveCaps agentMinutes). */
const AUDITOR_BOX_MAX_MIN = OPEN_AGENT_MINUTES;
/** A script folder named after an auditor (its own scratch folder, "auditor-a00be43/tab-and-end.json"). */
const AUDITOR_FOLDER_RE = /^(?:re-?)?auditor(?:[-_.]|$)/i;

/** When a run started (ms), from its run folder's stamp (local time, as audit-ready.mts reads it); null for no stamp. */
function runStartMs(name: string): number | null {
  const m = RUN_STAMP_RE.exec(name);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  const at = new Date(y, mo - 1, d, h, mi, s);
  // a stamp no clock shows (month 13, a time a daylight-saving change skips) is no start
  return stampForPath(at) === name.slice(0, 15) ? at.getTime() : null;
}

/**
 * A playtest run as the note names it, from its report.json: `what` ("a production run of behaviour.json at desktop and
 * phone-landscape"; null when the report cannot be read) and `script`, the script path it ran (forward slashes), else null.
 */
function runReport(projectRoot: string, stamp: string): { what: string | null; script: string | null } {
  let report: unknown;
  try {
    report = JSON.parse(readFileSync(path.join(projectRoot, PLAYTEST_RUNS_DIR, stamp, 'report.json'), 'utf8').replace(/^﻿/, ''));
  } catch {
    return { what: null, script: null };
  }
  if (!isRecord(report)) return { what: null, script: null };
  const sizes = (Array.isArray(report.sizes) ? report.sizes : []).flatMap((s: unknown) => {
    const id = field(s, 'id') ?? field(field(s, 'size'), 'id');
    return typeof id === 'string' ? [id] : [];
  });
  const at = sizes.length ? ` at ${andList([...new Set(sizes)])}` : '';
  if (typeof report.script === 'string') {
    const script = report.script.replace(/\\/g, '/');
    const mode = typeof report.mode === 'string' ? `${report.mode} ` : '';
    return { what: `a ${mode}run of ${path.posix.basename(script)}${at}`, script };
  }
  const production = Boolean(report.build) || field(report.target, 'kind') === 'production-build' || report.buildRecipe === 'static';
  return { what: `a ${production ? 'production ' : ''}playtest${at}`, script: null };
}

/** The auditors' runs in .pixelriver/agents.jsonl: name, start, end (its done time, else its box) and the done time (ms). */
function auditorLedgerSpans(projectRoot: string): Array<{ name: string; from: number; to: number; done: number | null }> {
  let runs: ReturnType<typeof readAgentRuns> = [];
  try {
    runs = readAgentRuns(projectRoot);
  } catch {
    runs = [];
  }
  return runs.flatMap((r) => {
    const started = r.startedAt;
    if (!isAuditorRun(r) || typeof started !== 'string' || !isIsoDateTime(started)) return [];
    const from = Date.parse(started);
    const end = [r.doneAt, r.stoppedAt, r.supersededAt].find((t): t is string => typeof t === 'string' && isIsoDateTime(t));
    const done = end === undefined ? null : Date.parse(end);
    return [{ name: r.name, from, to: done ?? from + (typeof r.box === 'number' && r.box > 0 ? r.box : AUDITOR_BOX_MAX_MIN) * 60_000, done }];
  });
}

/** The last overall result line among `lines`, as the note quotes it, or null. */
function notesResultLine(lines: string[]): string | null {
  const line = lines.filter((l) => NOTES_RESULT_RE.test(l)).at(-1);
  return line === undefined ? null : clipText(line.replace(/^\s*[-*+]\s+/, '').replace(/[*_]{2}/g, '').trim(), 160);
}

/**
 * The auditor's own lines of a notes file (references/done-audit.md, Record; as commands/critic.mts auditNotes reads
 * them): up to its last "Elapsed:" line that is no check's line, without the lines the lead marked "(lead)". `usedMin`:
 * the minutes that line says it used, or null with no such line (the lines then run to the file's end).
 */
function auditorLines(text: string): { lines: string[]; usedMin: number | null } {
  const all = text.split(/\r?\n/);
  const end = all.findLastIndex((l) => NOTES_ELAPSED_RE.test(l) && !LEAD_MARK_RE.test(l) && !CHECK_LINE_RE.test(l.replace(/[`*_]/g, '')));
  const lines = (end < 0 ? all : all.slice(0, end + 1)).filter((l) => !LEAD_MARK_RE.test(l));
  const elapsed = end < 0 ? null : NOTES_ELAPSED_RE.exec(all[end]);
  return { lines, usedMin: elapsed ? Number(elapsed[1]) : null };
}

/**
 * Are the auditor's lines in the file `now` as its copy at its stop has them? Lines compare without emphasis, spacing or
 * blank lines. With no "Elapsed:" line in the copy the auditor's lines end where it stopped, so lines after them are the
 * lead's and change nothing.
 */
function auditorLinesKept(copy: string, now: string): boolean {
  const key = (lines: string[]) => lines.map((l) => l.replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const kept = auditorLines(copy);
  const a = key(kept.lines);
  const b = key(auditorLines(now).lines);
  return a.every((l, i) => b[i] === l) && (kept.usedMin === null || b.length === a.length);
}

/** One of the final note's result items: its label and its text. */
type AuditResultItem = { label: string; text: string };

/**
 * The done audit as the final note says it, from its notes (.pixelriver/audit/notes.md, notes-2.md, reaudit-*.md), the
 * copy of each that the SubagentStop hook kept at its auditor's stop (hooks/subagent-stop.mts keepAuditorNotes) and the
 * agent ledger.
 * `runs`: each playtest run the auditor's notes cite or that started while an auditor ran, with what it ran, at which
 * sizes and who ran it: the auditor when the run's own script sits in an auditor's folder, or it started while an
 * auditor ran (from .pixelriver/agents.jsonl, which ends a run at its done time; else the start time at the top of its
 * notes), else the lead. A cited run whose report cannot be read is named as such.
 * `results`: per notes file, the auditor's own last result line (its lines: auditorLines), from the copy of that file
 * (the same start at its top) kept at its auditor's stop, with what changed in the auditor's lines since; the lead's
 * lines below them or marked "(lead)" change nothing. With no copy, the file's line: the auditor's while the file last
 * changed during an auditor's run, or when it stands above the auditor's "Elapsed:" line (the notes changing after the
 * auditor stopped is said); else the notes' line whose writer is not known. Null with no notes.
 */
export function auditRunsText(projectRoot: string): { runs: string; results: AuditResultItem[] } | null {
  const dir = path.join(projectRoot, AUDIT_NOTES_DIR);
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((n) => AUDIT_NOTES_RE.test(n));
  } catch {
    names = []; // no audit folder
  }
  const stops = readAuditStops(projectRoot);
  const files: Array<{ file: string; now: { text: string; mtimeMs: number }; copy: AuditStop | null }> = [];
  for (const name of names) {
    let now: { text: string; mtimeMs: number };
    try {
      now = { text: readFileSync(path.join(dir, name), 'utf8'), mtimeMs: statSync(path.join(dir, name)).mtimeMs };
    } catch {
      continue; // gone since the listing
    }
    const file = toPosix(path.join(AUDIT_NOTES_DIR, name));
    // the copy of this audit's file (the same start at its top; one from an earlier audit is another file's), from the
    // first auditor to stop after writing it: a later stop's copy may hold lines the lead wrote meanwhile
    const start = notesStartMs(now.text);
    const copy = start === null ? null : stops.filter((s) => s.file === file && s.notesStart === start).sort((a, b) => a.stoppedAt - b.stoppedAt)[0] ?? null;
    files.push({ file, now, copy });
  }
  if (!files.length) return null;
  const isFirst = (f: string) => path.posix.basename(f).startsWith('notes');
  files.sort((a, b) => (isFirst(a.file) === isFirst(b.file) ? a.now.mtimeMs - b.now.mtimeMs : isFirst(a.file) ? -1 : 1));
  let folders: string[] = [];
  try {
    folders = readdirSync(path.join(projectRoot, PLAYTEST_RUNS_DIR));
  } catch {
    folders = [];
  }
  const ran = new Set(folders);
  const ledger = auditorLedgerSpans(projectRoot);
  const spans: Array<{ from: number; to: number }> = [...ledger];
  const cited = new Set<string>();
  const results: AuditResultItem[] = [];
  const hms = (ms: number) => isoDateTime(new Date(ms)).slice(11, 19);
  for (const { file, copy, now } of files) {
    // the auditor's words: its copy's lines, else the file's (auditorLines: the lead's lines left out)
    const text = copy ? copy.text : now.text;
    const own = auditorLines(text);
    for (const m of own.lines.join('\n').matchAll(CITED_RUN_RE)) {
      // a stamp under another folder is no playtest run; a bare one names a run only when that run folder is there
      if (m[1] !== undefined && m[1] !== 'playtest') continue;
      for (const stamp of [`${m[2]}-${m[3]}`, ...(m[4] ?? '').split('/').filter(Boolean).map((t) => `${m[2]}-${t}`)]) {
        if (m[1] === 'playtest' || ran.has(stamp)) cited.add(stamp);
      }
    }
    const from = notesStartMs(text);
    if (from !== null) {
      // with no "Elapsed:" line, until the auditor stopped (its copy) or the file last changed, within the longest box
      const to = own.usedMin !== null ? from + (own.usedMin + 1) * 60_000 : Math.min(copy ? copy.stoppedAt : now.mtimeMs, from + AUDITOR_BOX_MAX_MIN * 60_000);
      // the ledger's start and done time are the auditor's own: the notes' estimate counts only where none covers it
      if (!ledger.some((s) => s.done !== null && s.from <= to && from <= s.to)) spans.push({ from, to });
    }
    const line = notesResultLine(own.lines);
    if (copy) {
      const at = `as ${copy.name} left it at ${hms(copy.stoppedAt)} UTC`;
      let changed = '';
      if (!auditorLinesKept(copy.text, now.text)) {
        const later = notesResultLine(auditorLines(now.text).lines);
        changed = later === line
          ? '; the auditor\'s lines in the file were changed after it stopped, not this one'
          : later === null
            ? '; the auditor\'s lines in the file were changed after it stopped and now hold no result line'
            : `; the auditor's lines in the file were changed after it stopped, and their last result line is now "${later}"`;
      }
      results.push({ label: 'The auditor\'s result line', text: `${line === null ? `none: the auditor left no result line in ${file} (${at})` : `"${line}" (${file}, ${at})`}${changed}` });
      continue;
    }
    if (line === null) continue;
    const t = now.mtimeMs;
    const ended = ledger.map((s) => s.to).filter((x) => x < t);
    if (!ledger.length) {
      results.push({ label: 'The audit notes\' result line', text: `"${line}" (${file}); no auditor run is recorded in .pixelriver/agents.jsonl, so who wrote it is not known` });
    } else if (ledger.some((s) => s.from - RUN_EDGE_SLACK_MS <= t && t <= s.to + RUN_EDGE_SLACK_MS)) {
      results.push({ label: 'The auditor\'s result line', text: `"${line}" (${file}, last changed while the auditor ran)` });
    } else if (!ended.length) {
      results.push({ label: 'The audit notes\' result line', text: `"${line}" (${file}, last changed before the auditor started)` });
    } else if (own.usedMin !== null) {
      // above the auditor's last line: the lead writes below it (its short-form checks under 2 h), so a later change is
      // said, not taken as the lead's
      results.push({ label: 'The auditor\'s result line', text: `"${line}" (${file}, above the auditor's Elapsed line); the notes changed after the auditor stopped (at ${hms(t)} UTC; its run ended at ${hms(Math.max(...ended))} UTC), and no copy of them from its stop was kept` });
    } else {
      results.push({ label: 'The audit notes\' result line', text: `"${line}" (${file}); the file changed at ${hms(t)} UTC, after the auditor's run ended (${hms(Math.max(...ended))} UTC), and no copy of it from the auditor's stop was kept, so this line may be the lead's` });
    }
  }
  // a run's own evidence first: a script in an auditor's folder (named after its ledger run, or "auditor-…")
  const auditors = new Set(ledger.map((s) => s.name.toLowerCase()));
  const inAuditorFolder = (script: string | null) => script !== null && script.split('/').slice(0, -1).some((seg) => auditors.has(seg.toLowerCase()) || AUDITOR_FOLDER_RE.test(seg));
  const during = (t: number | null) => t !== null && spans.some((s) => s.from <= t && t <= s.to);
  const runs = [...new Set([...cited, ...folders.filter((f) => during(runStartMs(f)))])]
    .map((stamp) => ({ stamp, start: runStartMs(stamp), ...runReport(projectRoot, stamp) }))
    .sort((a, b) => (a.start ?? 0) - (b.start ?? 0) || (a.stamp < b.stamp ? -1 : 1));
  const said = (rs: typeof runs) => andList(rs.map((r) => `${r.what ?? 'a run whose report.json cannot be read'} (${r.stamp})`));
  if (!runs.length) return { runs: 'the audit notes cite no playtest run, and none started while an auditor ran', results };
  const mine = runs.filter((r) => inAuditorFolder(r.script) || during(r.start));
  const rest = runs.filter((r) => !mine.includes(r));
  const unknown = 'no auditor run in .pixelriver/agents.jsonl, no start time at the top of the notes';
  if (!spans.length && !mine.length) return { runs: `who ran each is not recorded (${unknown}): ${said(runs)}`, results };
  const others = !rest.length ? '' : spans.length ? `; its notes cite the lead's runs: ${said(rest)}` : `; who ran the others is not recorded (${unknown}): ${said(rest)}`;
  return { runs: `the auditor ran ${mine.length ? said(mine) : 'no playtest of its own'}${others}`, results };
}

/** Most asked-for items and checklist lines the note lists one by one. */
const MAX_LISTED = 12;

/**
 * How a build stands at done on a time budget with a lane open: "done under the 1-hour time budget with Looks open
 * (11 of 13 below the bar)", "done past the 4-hour time budget …" when it was done after the budget (as the note's
 * first line counts it: within or past), "done on the …" when the clock is not known. Null unless the stage is done, a
 * budget is set and a lane is open (a stand-in is no open lane). Looks says how many critic dimensions are below the
 * bar, else its lane's own words.
 */
function doneStanding(project: ReturnType<typeof readProject>, open: string[], looksText: string, scores: ReturnType<typeof lastCriticScores>, now: Date): string | null {
  const b = budgetOf(project);
  if (project?.stage !== 'done' || !b || !open.length) return null;
  const scored = scores ? scores.below.filter((x) => x.score !== null).length : 0;
  const unscored = scores ? scores.below.length - scored : 0;
  const looks = scores && scores.below.length ? `${scored} of ${scores.rows.length} below the bar${unscored ? `, ${unscored} not scored` : ''}` : clipText(plain(looksText), 80);
  const detail = open.includes('Looks') ? ` (${open.length > 1 ? 'Looks: ' : ''}${looks})` : '';
  // the clock stops at budget.doneAt; the headline says "within" up to the last minute of the budget, "past" after it
  const c = budgetClock(b, now);
  const side = !c.known ? 'on' : c.elapsed > c.total ? 'past' : 'under';
  return `done ${side} the ${b.hours}-hour time budget with ${andList(open)} open${detail}`;
}

/**
 * The note's "Where it stands" items: Works, Looks and Owner apart (progress.mts computeLanes), then which
 * lane is open; at done on a time budget with a lane open, that it is done under (or past) the budget with it open
 * (`standing`, doneStanding: the last message's opening carries it too). A core loop the owner never judged says so
 * plainly ("you haven't played the core loop yet"), unless the owner's play reports were counted (as `pixelriver status`
 * counts them: the plan's outline and log.md); beside it, the shipped files the done audit's record lists as approved
 * by a stand-in.
 */
function lanesItems(projectRoot: string, project: ReturnType<typeof readProject>, pages: BundlePage[], scores: ReturnType<typeof lastCriticScores>, now: Date): { items: string[]; standing: string | null } {
  const juice = pages.find((p) => p.path === 'polish/juice.md' && !p.error);
  let reviewOpen = null;
  try {
    reviewOpen = reviewStatus({ cwd: projectRoot, env: { PATH: '' } }).open.length;
  } catch {
    reviewOpen = null;
  }
  const plan = pages.find((p) => p.path === 'plan.md' && !p.error) ?? null;
  let logText = '';
  try {
    logText = readFileSync(path.join(wikiRootFor(projectRoot, project), 'log.md'), 'utf8');
  } catch {
    logText = '';
  }
  const log = juice ? criticLog(juice.body) : null;
  // the owner's lane as the user's yes on this machine stands: a cloned project.json's own hands-off build has an owner
  const l = computeLanes(projectRoot, grantedProject(projectRoot, project), { critic: criticSummary(log, project, null, { capped: criticReading(projectRoot, project, log).capped, root: projectRoot }), reviewOpen, outline: planOutline(plan), logText });
  const word = (x: ReturnType<typeof computeLanes>['works']) => (x.met === true ? 'met' : x.met === null ? 'stand-in' : 'open');
  const core = areaState(readVerdicts(projectRoot), CORE_LOOP).state;
  const unplayed = (core === 'unjudged' || core === 'skipped') && !(l.owner.reports !== undefined && l.owner.reports > 0) ? '; you haven\'t played the core loop yet' : '';
  // the done audit record's stand-in approvals line (references/done-audit.md, Record): shipped files the owner never judged
  const verification = pages.find((p) => p.path === 'tech/verification.md' && !p.error);
  const approved = verification ? [...verification.body.matchAll(/^\s*(?:[-*+]\s+)?approved by a stand-in, not judged by the owner\s*:\s*(\S.*)$/gim)].at(-1)?.[1] : undefined;
  const standIns = approved ? `; approved by a stand-in, not judged by the owner: ${clipText(approved, 300)}` : '';
  const standing = doneStanding(project, l.open, l.looks.text, scores, now);
  return {
    items: [
      `- **Works (tests):** ${word(l.works)}: ${sentenceEnd(l.works.text)}`,
      `- **Looks (critics):** ${word(l.looks)}: ${sentenceEnd(l.looks.text)}`,
      `- **Owner (your verdicts):** ${word(l.owner)}: ${sentenceEnd(`${l.owner.text}${unplayed}${standIns}`)}`,
      `- **Done needs all three:** ${standing ? `${standing}.` : l.open.length ? `open: ${l.open.join(', ')}.` : 'all three met.'}`,
    ],
    standing,
  };
}

/** The launch facts the note's Play it lines read (gameLaunch, or a test's own). */
type NoteLaunch = { url: string | null; running?: boolean | null; dev?: string | null } | null;

/**
 * The `## Final note` section text: the plain-language final report. Its first line says how the build ended,
 * then Where it stands (the Works, Looks and Owner lanes and which is open), Play it
 * (URL, whether it ran, controls, the done audit's Gamepad line), What you asked for, Critic scores (all
 * 13 under display names; changes built after the last round marked unrated), Not proven (known gaps, who ran the done
 * audit's runs and the auditor's own result line, findings closed without a regression scenario), Awaiting your
 * judgment, Overrides and additions after done, and Time and spend (build time against the budget, spend, Claude usage
 * where readable, Claude Code's cost where recorded, how each check ran).
 */
export function finalNoteText(projectRoot: string, opts: { now?: Date; spend?: string | null; launch?: NoteLaunch } = {}) {
  return finalNoteParts(projectRoot, opts).text;
}

/** finalNoteText's text, and `standing`: done under a time budget with a lane open (doneStanding), else null. */
function finalNoteParts(projectRoot: string, { now = new Date(), spend = null, launch = null }: { now?: Date; spend?: string | null; launch?: NoteLaunch } = {}): { text: string; standing: string | null } {
  const project = withHold(readProject(projectRoot), holdSince(projectRoot), now);
  const wikiRoot = wikiRootFor(projectRoot, project);
  const pages = loadBundle(wikiRoot);
  const scores = lastCriticScores(pages, project, projectRoot);
  const port = validPort(project?.port) ?? launchConfigs(projectRoot).find((c) => c.port)?.port ?? null;
  const url = launch?.url ?? (port ? `http://localhost:${port}/` : null);
  const dev = launch?.dev ?? devCommand(projectRoot);
  const serve = dev ? `\`${dev}\`` : 'the dev server';
  const where = url
    ? `${url} (${launch?.running === true ? `running when this note was written; ${serve} serves it` : launch?.running === false ? `start it with ${serve}` : `${serve} serves it`})`
    : `no dev port is recorded (pixelriver/project.json port): ${serve} prints the address`;
  const controls = controlsText(pages);
  const scope = pages.find((p) => p.path === 'design/scope.md' && !p.error);
  const asked = scope ? askedItems(scope.text).map((a) => plain(a.text)).filter(Boolean) : [];
  const judgment = judgmentItems(pages);
  const overrides = overridesText(project);
  const after = afterDoneText(projectRoot, project);
  const closed = closedWithoutScenario(projectRoot);
  const usage = usageText(projectRoot);
  const cost = costText(projectRoot);
  const ran = orchestrations(projectRoot);
  const lan = lanCommand(projectRoot);
  const phone = lan ? [`- **On a phone:** on the same Wi-Fi, stop the dev server and run \`${lan}\`, then open the Network address it prints (the first time, Windows may ask to let Node.js through the firewall: allow private networks).`] : [];
  const lanes = lanesItems(projectRoot, project, pages, scores, now);
  const out = ['## Final note', '', headline(project, pages, now, scores, projectRoot), '', '### Where it stands', '', ...lanes.items, '', '### Play it', '', `- **Where:** ${where}`, ...phone, `- **Controls:** ${controls ? sentenceEnd(controls) : 'see design/controls.md (no input map table to read).'}`];
  // the done audit's Gamepad line, as tested (references/done-audit.md, Record): the controls above name the pad
  const verification = pages.find((p) => p.path === 'tech/verification.md' && !p.error);
  const record = verification ? auditRecord(verification.body) : null;
  const controlsPage = pages.find((p) => p.path === 'design/controls.md' && !p.error);
  if (record?.gamepad) out.push(`- **Gamepad:** ${sentenceEnd(record.gamepad)}`);
  else if (record?.result && controlsPage && mapsGamepad(controlsPage.body)) out.push('- **Gamepad:** the done audit records no Gamepad line, so how the pad was tested is not known.');
  out.push('', '### What you asked for', '');
  if (asked.length) {
    for (const a of asked.slice(0, MAX_LISTED)) out.push(`- ${clipText(a, 160)}`);
    if (asked.length > MAX_LISTED) out.push(`- and ${asked.length - MAX_LISTED} more (design/scope.md ## Asked for)`);
  } else out.push('- Nothing is listed under design/scope.md ## Asked for.');
  out.push(`- **What is in:** ${sentenceEnd(whatIsIn(pages))}`);
  out.push('', '### Critic scores', '');
  if (scores) {
    const row = (x: { label: string; score: number | null; from: number | null; capped: string | null }) => {
      const notes = [x.score !== null && x.score < scores.bar && x.capped === null ? 'below' : '', x.from !== null && x.from !== scores.round ? `round ${x.from}` : '', x.capped !== null && (x.score === null || x.score < scores.bar) ? `capped by the brief: "${clipText(x.capped, 60)}"` : ''].filter(Boolean);
      return `${x.label} ${x.score === null ? 'not scored' : scoreText(x.score)}${notes.length ? ` (${notes.join('; ')})` : ''}`;
    };
    out.push(`- **Round ${scores.round}${scores.rounds === scores.round ? ` of ${scores.rounds}` : ''} (bar ${scores.bar}):** ${scores.rows.map(row).join(', ')}.`);
    if (scores.built.length) out.push(`- **Built after round ${scores.round}, not rated by a critic:** ${sentenceEnd(scores.built.join(' '))}`);
  } else out.push('- No critic round was logged.');
  out.push('', '### Not proven', '', `- **Known gaps:** ${sentenceEnd(knownGaps(projectRoot, pages, project, now, scores))}`);
  // who ran what the done audit judged, and the auditor's own words (a report must not lend the lead's runs to it)
  const audit = auditRunsText(projectRoot);
  if (audit) {
    out.push(`- **Done audit runs:** ${sentenceEnd(audit.runs)}`);
    for (const r of audit.results) out.push(`- **${r.label}:** ${sentenceEnd(r.text)}`);
  }
  if (closed.length) {
    const why = (f: ReturnType<typeof closedWithoutScenario>[number]) => (f.status === 'not a defect' ? 'not a defect' : 'fixed, but no test could script it');
    // the row's cell says "unscriptable: <why> (`file:line`)" or "not a defect: <measured>"
    const note = (f: ReturnType<typeof closedWithoutScenario>[number]) => plain(f.note).replace(/^(?:unscriptable|not a defect)\s*:\s*/i, '');
    out.push(`- **Closed without a regression test:** ${sentenceEnd(closed.slice(0, MAX_LISTED).map((f) => `${f.id} ${clipText(plain(f.title), 80)} (${why(f)}${note(f) ? `: ${clipText(note(f), 100)}` : ''})`).join('; '))}`);
  }
  out.push('', '### Awaiting your judgment', '');
  if (judgment.length) for (const j of judgment.slice(0, MAX_LISTED)) out.push(`- ${j}`);
  else out.push('- Nothing is marked "(user judgment)" in the plan: play it and say what to change.');
  const feelChanged = feelTargetsChanged(projectRoot);
  if (feelChanged.length) out.push(`- **Feel targets changed during the build:** ${sentenceEnd(feelChanged.slice(0, MAX_LISTED).join('; '))}`);
  out.push('', '### Overrides and additions after done', '', `- **Overrides:** ${overrides.length ? sentenceEnd(overrides.join('; ')) : 'none.'}`, `- **After done:** ${after.length ? sentenceEnd(after.join('; ')) : 'nothing.'}`);
  out.push('', '### Time and spend', '', buildTimeItem(project, now), `- **Spend (\`pixelriver services spend\`):** ${spend ? roundMoney(spend.replace(/\s+/g, ' ').trim()) : 'no paid calls are recorded'}`);
  if (usage) out.push(`- **Claude usage:** ${sentenceEnd(usage)}`);
  if (cost) out.push(`- **Claude Code cost:** ${sentenceEnd(cost)}`);
  if (ran.length) out.push(`- **Checks ran as:** ${sentenceEnd(ran.map(ranAsText).join('; '))}`);
  out.push('');
  return { text: out.join('\n'), standing: lanes.standing };
}

/** The headings of a page body (fences blanked): `[{ i, level, title }]`. */
function headingsOf(body: string) {
  const heads: Array<{ i: number; level: number; title: string }> = [];
  fenceBlanked(body).forEach((l, i) => {
    const h = HEADING_RE.exec(l);
    if (h) heads.push({ i, level: h[1].length, title: h[2].trim() });
  });
  return heads;
}

/**
 * `pixelriver wiki note final --refresh-time`: rewrite only the Final note's clock lines from the clock as it is now
 * (budget.doneAt once stage=done stopped it), so a reopen, or a note drafted before stage=done, keeps every other edit:
 * the Build time item, and the generated first line (`head`) while it still opens as PixelRiver wrote it (HEADLINE_RE). The
 * Build time line keeps its form (a list item, or a labelled paragraph as a rewrite of the note may have it). With no
 * Build time line, an item goes first under the heading; a missing first line is not added.
 */
function refreshBuildTime(p: ReturnType<typeof readPage>, project: ReturnType<typeof readProject>, now: Date, write: boolean, head: string) {
  const lines = p.body.split('\n');
  /** The note's bounds in `lines` as they are now: its heading, the next heading of its level, its first sub-heading. */
  const note = () => {
    const body = lines.join('\n');
    const heads = headingsOf(body);
    const have = heads.find((h) => h.level === 2 && /^final note\b/i.test(h.title));
    if (!have) throw new CliError('game.md has no "## Final note" to refresh: run "pixelriver wiki note final" first', 1);
    const end = heads.find((h) => h.i > have.i && h.level <= 2)?.i ?? lines.length;
    return { blanked: fenceBlanked(body), have, end, subAt: heads.find((h) => h.i > have.i)?.i ?? end };
  };
  const { blanked, have, end } = note();
  const item = buildTimeItem(project, now);
  let at = -1;
  for (let i = have.i + 1; i < end && at < 0; i++) if (BUILD_TIME_LINE_RE.test(blanked[i])) at = i;
  let changed;
  if (at >= 0) {
    // the loop above found at by this test on blanked[at], which is lines[at] (fenceBlanked keeps unfenced lines as they are)
    const prefix = BUILD_TIME_LINE_RE.exec(lines[at])![1];
    const indent = /^\s*/.exec(lines[at])![0].length;
    const wraps = (i: number) => lines[i].trim() && !LIST_ITEM_RE.test(lines[i]) && !HEADING_RE.test(lines[i]) && !/^\s*<!--/.test(lines[i]);
    let to = at;
    if (/[-*+]\s+$/.test(prefix)) {
      // an item's wrapped lines: indented deeper than its bullet
      while (to + 1 < end && wraps(to + 1) && /^\s*/.exec(lines[to + 1])![0].length > indent) to++;
    } else {
      // a paragraph's wrapped lines: until a line ends a sentence; a line that starts a sentence or a label ("**What is
      // in:**", "Played on …") is the builder's and stays
      while (to + 1 < end && !/[.!?]\s*$/.test(lines[to]) && wraps(to + 1) && /^\s*[a-z0-9(,;]/.test(lines[to + 1])) to++;
    }
    const next = `${prefix}${item.replace(/^- /, '')}`;
    changed = lines.slice(at, to + 1).join('\n') !== next;
    lines.splice(at, to - at + 1, next);
  } else {
    let i = have.i + 1;
    while (i < end && !lines[i].trim()) i++;
    // a blank line after it unless a list item follows (the next heading, or the note's prose, keeps its gap)
    lines.splice(i, 0, item, ...(i < end && LIST_ITEM_RE.test(lines[i]) ? [] : ['']));
    changed = true;
  }
  // the first line: a paragraph above the note's first sub-heading that still opens as headline() writes it (its
  // wrapped lines included), never one inside a fence
  let headline = null;
  const n = note();
  for (let i = n.have.i + 1; head && i < n.subAt; i++) {
    if (!HEADLINE_RE.test(n.blanked[i]) || (i > n.have.i + 1 && lines[i - 1].trim())) continue;
    let to = i;
    while (to + 1 < n.subAt && lines[to + 1].trim() && !LIST_ITEM_RE.test(lines[to + 1]) && !/^\s*<!--/.test(lines[to + 1])) to++;
    if (lines.slice(i, to + 1).join('\n') !== head) {
      lines.splice(i, to - i + 1, head);
      headline = head;
      changed = true;
    }
    break;
  }
  if (changed && write) writePage(p, p.head + lines.join('\n'));
  return { page: 'game.md' as const, text: headline ? `${headline}\n\n${item}` : item, headline, written: Boolean(changed && write), replaced: false, refreshed: true };
}

/**
 * `pixelriver wiki note final`: write game.md's `## Final note` from the records (before `## Wiki map`, else before
 * `## Open questions`, else at the end), for the builder to edit. An existing Final note is kept unless `replace`, or
 * unless it is a draft written before stage=done (its first line "Not done yet (stage: …)") and the stage is now done:
 * the done note replaces that draft (`draftReplaced`, its old first line);
 * `refreshTime` rewrites only its clock lines, the Build time item and the generated first line (to budget.doneAt, or
 * to now while the clock runs; `headline` is the new first line when it changed). `running`: a budget whose clock has
 * not stopped yet (no budget.doneAt), so the time is counted to now.
 * `launch` (gameLaunch): the URL and whether the game answered, for the note's Play it lines.
 */
export function finalNote(projectRoot: string, { now = new Date(), spend = null, replace = false, write = true, refreshTime = false, launch = null }: { now?: Date; spend?: string | null; replace?: boolean; write?: boolean; refreshTime?: boolean; launch?: Awaited<ReturnType<typeof gameLaunch>> | NoteLaunch } = {}): { page: 'game.md'; text: string; written: boolean; replaced: boolean; draftReplaced?: string; refreshed?: boolean; headline?: string | null; running: boolean; standing?: string | null } {
  if (refreshTime && replace) throw new CliError('--refresh-time rewrites only the clock lines (the first line and Build time) and --replace the whole note: give one of them', 2);
  const project = withHold(readProject(projectRoot), holdSince(projectRoot), now);
  const b = budgetOf(project);
  const running = Boolean(b && !b.doneAt);
  const wikiRoot = wikiRootFor(projectRoot, project);
  if (refreshTime) {
    const p = readPage(wikiRoot, 'game.md');
    if (p.error) throw new CliError(`game.md: its frontmatter does not parse (${p.error.message}): fix it first`, 1);
    const pages = loadBundle(wikiRoot);
    return { ...refreshBuildTime(p, project, now, write, headline(project, pages, now, lastCriticScores(pages, project, projectRoot), projectRoot)), running };
  }
  const { text, standing } = finalNoteParts(projectRoot, { now, spend, launch });
  if (!write) return { page: 'game.md', text, written: false, replaced: false, running, standing };
  const p = readPage(wikiRoot, 'game.md');
  if (p.error) throw new CliError(`game.md: its frontmatter does not parse (${p.error.message}): fix it first`, 1);
  const lines = p.body.split('\n');
  const heads = headingsOf(p.body);
  const have = heads.find((h) => h.level === 2 && /^final note\b/i.test(h.title));
  const add = text.replace(/\n$/, '').split('\n');
  let draft = null;
  if (have) {
    const end = heads.find((h) => h.i > have.i && h.level <= 2)?.i ?? lines.length;
    // a note drafted before stage=done ("Not done yet (stage: …)") is the draft the done note replaces
    const first = lines.slice(have.i + 1, end).find((l) => l.trim()) ?? '';
    draft = project?.stage === 'done' && /^Not done yet \(stage: /.test(first.trim()) ? first.trim() : null;
    if (!replace && draft === null) throw new CliError('game.md already has a "## Final note": edit it; --refresh-time rewrites only its clock lines (the first line and Build time, to budget.doneAt), --replace the whole note from the records (your edits there are lost); --print shows the new text', 1);
    lines.splice(have.i, end - have.i, ...add, ...(end < lines.length ? [''] : []));
  } else {
    const before = heads.find((h) => h.level === 2 && /^wiki map\b/i.test(h.title)) ?? heads.find((h) => h.level === 2 && /^open questions\b/i.test(h.title));
    if (before) lines.splice(before.i, 0, ...(before.i > 0 && lines[before.i - 1].trim() ? [''] : []), ...add, '');
    else lines.push(...(lines.length && lines.at(-1)!.trim() ? [''] : []), ...add, '');
  }
  writePage(p, p.head + lines.join('\n'));
  return { page: 'game.md', text, written: true, replaced: Boolean(have), ...(draft !== null ? { draftReplaced: draft } : {}), running, standing };
}

/**
 * `pixelriver critic record --round <n>` for the scoped extra round: write its durable mark, "Scoped round: <the
 * dimensions>", under the round's heading in polish/juice.md (wiki.mts criticRoundScope reads it before the git-ignored
 * packet.json). Returns what it did as a line for the command's text: written, already there (the same or other
 * dimensions), or the round not logged yet.
 */
export function markScopedRound(projectRoot: string, project: Record<string, unknown> | null, n: number, dims: string[]): { written: boolean; text: string } {
  const mark = `Scoped round: ${dims.join(', ')}`;
  const notLogged = { written: false, text: `  round ${n} is the scoped extra round (${dims.join(', ')}): log it in polish/juice.md with a "${mark}" line under its heading (lint reads the dimensions it leaves out from earlier rounds)` };
  let page;
  try {
    page = readPage(wikiRootFor(projectRoot, project), 'polish/juice.md');
  } catch {
    return notLogged;
  }
  if (page.error) return notLogged;
  const r = criticLog(page.body)?.rounds.find((x) => x.n === n);
  if (!r) return notLogged;
  if (r.scoped) {
    const same = r.scoped.length === dims.length && dims.every((d) => r.scoped!.includes(d));
    return { written: false, text: same ? `  polish/juice.md round ${n} already says "${mark}"` : `  polish/juice.md round ${n} says "Scoped round: ${r.scoped.join(', ')}", but its packet scored ${dims.join(', ')}: correct the line` };
  }
  const lines = page.body.split('\n');
  lines.splice(r.line + 1, 0, '', mark);
  writePage(page, page.head + lines.join('\n'));
  return { written: true, text: `  wrote "${mark}" under round ${n} in polish/juice.md (the scoped extra round: lint reads the other dimensions from earlier rounds)` };
}

/**
 * `pixelriver critic record --round <n>` for a look check made while the game was being built (its packet's `window.look`):
 * write the durable mark under the round's heading in polish/juice.md, as markScopedRound does. What it did as a line, or
 * null for a round that is none.
 * @param [opts] `look`: what the caller found for a round with no packet (checks-due.mts newestIsLookCheck)
 */
export function markLookRound(projectRoot: string, project: Record<string, unknown> | null, n: number, { look = false }: { look?: boolean } = {}): string | null {
  if (!look && !isLookRound(projectRoot, { n, look: false })) return null;
  let page;
  try {
    page = readPage(wikiRootFor(projectRoot, project), 'polish/juice.md');
  } catch {
    page = null;
  }
  const r = page && !page.error ? criticLog(page.body)?.rounds.find((x) => x.n === n) : null;
  if (!page || !r) return `  round ${n} is a look check made while building: log it in polish/juice.md with the line "${LOOK_ROUND_LINE}" under its heading`;
  if (r.look) return null;
  const lines = page.body.split('\n');
  lines.splice(r.line + 1, 0, '', LOOK_ROUND_LINE);
  writePage(page, page.head + lines.join('\n'));
  return `  wrote "${LOOK_ROUND_LINE}" under round ${n} in polish/juice.md`;
}

/** The `pixelriver ship-check` warnings the Final note answers: each is fixed, or named in the note with its reason. */
const NOTE_SHIP_RULES = Object.freeze(['automation-branch', 'kit-edited', 'waiver-cap']);
/** How far back the commit-gate reasons are read, and how many are listed before the rest are counted. */
const GATE_REASON_COMMITS = 500;
const MAX_GATE_REASONS = 12;

/**
 * The commit-gate reasons in the project's commits, newest first: the `Wiki-unchanged:` and `No-learnings:` trailers
 * the commit gate wrote. Null when git lists no commit of the project (no git, no repository, no commit yet).
 * @param [opts] `git` replaces the git read (tests)
 */
export function gateReasons(projectRoot: string, { git = gitCall }: { git?: typeof gitCall } = {}): Array<{ sha: string; key: 'Wiki-unchanged' | 'No-learnings'; value: string }> | null {
  const log = git(projectRoot, ['log', '--no-color', '--format=%x1e%h%x1f%B', '-n', String(GATE_REASON_COMMITS), '--', '.']);
  if (typeof log !== 'string') return null;
  const out: Array<{ sha: string; key: 'Wiki-unchanged' | 'No-learnings'; value: string }> = [];
  for (const rec of log.split('\x1e')) {
    const [sha = '', body = ''] = rec.split('\x1f');
    for (const m of body.matchAll(/^(Wiki-unchanged|No-learnings):[ \t]*(\S.*?)\s*$/gm)) out.push({ sha: sha.trim(), key: m[1] as 'Wiki-unchanged' | 'No-learnings', value: m[2] });
  }
  return out;
}

type ShipReport = {
  ok: boolean | null; errors: number | null; warnings: number | null; answer: Record<string, number>; weight: string | null;
  waivers: { counted: number; list: Array<{ key: string; reason: string; counted: boolean; note?: string }> } | null;
  gateReasons: ReturnType<typeof gateReasons>; lines: string[];
};

/** The fields of a ship check's result that shipReport reads: what deps.shipCheck gives in tests. */
type ShipCheckRead = Pick<ReturnType<typeof import('./shipcheck.mts').shipCheck>, 'ok' | 'dist' | 'errors' | 'warnings' | 'weight' | 'waivers'>;

/**
 * The ship check as `pixelriver wiki note final` prints it under the note (`lines`): its result, with the warnings
 * the note answers (NOTE_SHIP_RULES) named; the `weight:` line; every active ship.* waiver with its reason, as
 * `pixelriver ship-check` lists them; then the commit-gate reasons, which are listed and never counted. A check that
 * could not run is said so with its error (`ok` null). `deps.shipCheck` and `deps.gitCall` replace the check and
 * the git read (tests).
 */
async function shipReport(projectRoot: string, project: Record<string, any> | null, deps: { shipCheck?: (opts: { projectRoot: string; project: Record<string, any> | null }) => ShipCheckRead; gitCall?: typeof gitCall } = {}): Promise<ShipReport> {
  const lines: string[] = [];
  const out: ShipReport = { ok: null, errors: null, warnings: null, answer: {}, weight: null, waivers: null, gateReasons: null, lines };
  let r = null;
  try {
    const mod = await import('./shipcheck.mts');
    r = (deps.shipCheck ?? mod.shipCheck)({ projectRoot, project });
    for (const rule of NOTE_SHIP_RULES) {
      const n = r.warnings.filter((w) => w.rule === rule).length;
      if (n) out.answer[rule] = n;
    }
    const answer = Object.entries(out.answer).map(([rule, n]) => (n > 1 ? `${rule} (${n})` : rule));
    lines.push(`ship check: ${r.ok ? 'clean' : 'NOT clean'}: ${count(r.errors.length, 'error')}, ${count(r.warnings.length, 'warning')} (pixelriver ship-check lists each)${answer.length ? `; fix or answer in the note: ${answer.join(', ')}` : ''}`);
    lines.push(r.weight?.line ?? `weight: not measured (no build in ${r.dist}/)`);
    const listed = mod.waiverLines(r.waivers);
    lines.push(...(listed.length ? listed : ['waivers: none']));
    Object.assign(out, { ok: r.ok, errors: r.errors.length, warnings: r.warnings.length, weight: r.weight?.line ?? null, waivers: r.waivers ?? null });
  } catch (err) {
    lines.push(`ship check: could not run (${clipText(String(errorMessage(err) ?? err), 200)}): run pixelriver ship-check and read its error`);
  }
  out.gateReasons = gateReasons(projectRoot, deps.gitCall ? { git: deps.gitCall } : {});
  if (out.gateReasons === null) lines.push('commit-gate reasons: not read (git lists no commit of this project)');
  else if (!out.gateReasons.length) lines.push('commit-gate reasons: none');
  else {
    lines.push(`commit-gate reasons: ${out.gateReasons.length} (listed, not counted)`);
    for (const g of out.gateReasons.slice(0, MAX_GATE_REASONS)) lines.push(`  ${g.sha} ${g.key}: ${clipText(g.value, 160)}`);
    if (out.gateReasons.length > MAX_GATE_REASONS) lines.push(`  and ${out.gateReasons.length - MAX_GATE_REASONS} more (git log)`);
  }
  return out;
}

/**
 * `pixelriver wiki note final` as the command runs it: where the game runs and how to start it (gameLaunch; the host profile
 * from host.mts picks the start instructions), the note (finalNote with that launch), the wiki health line, the ship
 * check (`ship`, shipReport; not with `refreshTime`, which rewrites the clock lines only) and `next`: the lines
 * printed after the note (start the game, or, where the run's background shells end with it (backgroundEndsWithRun),
 * give the owner the command and the URL; the health line, the ship check with its weight line, waiver list and
 * commit-gate reasons, then the opening of the agent's last message to the owner: "<Title> is done and running at
 * <URL>", or at done under a time budget with a lane open "<Title> is done under the 1-hour time budget with Looks open
 * (11 of 13 below the bar), and running at <URL>"). `deps.probe`, `deps.host`, `deps.health`, `deps.shipCheck` and `deps.gitCall` replace the port check, the
 * host profile, the health line, the ship check and the git read (tests).
 */
export async function finalNoteReport(projectRoot: string, { now = new Date(), spend = null, replace = false, write = true, refreshTime = false, env = process.env, deps = {} }: {
  now?: Date; spend?: string | null; replace?: boolean; write?: boolean; refreshTime?: boolean; env?: Record<string, string | undefined>;
  deps?: {
    probe?: (port: number) => Promise<boolean>; host?: Record<string, any> | null; health?: (root: string) => { line: string };
    shipCheck?: (opts: { projectRoot: string; project: Record<string, any> | null }) => ShipCheckRead; gitCall?: typeof gitCall;
  };
} = {}) {
  let host = deps.host;
  if (host === undefined) {
    try {
      const { detectHost } = await import('./host.mts');
      host = detectHost({ env });
    } catch {
      host = null;
    }
  }
  const launch = await gameLaunch(projectRoot, { probe: deps.probe ?? portOpen, host, endsWithRun: backgroundEndsWithRun(env) });
  const r = finalNote(projectRoot, { now, spend, replace, write, refreshTime, launch });
  let health = null;
  try {
    health = (deps.health ?? wikiHealth)(projectRoot).line;
  } catch {
    health = null;
  }
  const project = readProject(projectRoot);
  const title = typeof project?.title === 'string' && project.title.trim() ? project.title.trim() : 'The game';
  const next = [];
  const at = launch.url ? ` at ${launch.url}` : '';
  if (launch.running && launch.endsWithRun) next.push(`the game answers${at} now, but this run's background shells end with it: give the owner ${ownerStart(projectRoot, launch.dev, launch.url)}`);
  else if (launch.running) next.push(`the game answers${at}: it is running for the owner`);
  else if (launch.endsWithRun) next.push(`the game is not running${at}: ${launch.how}`);
  // a background shell that stops later (a host limit) may leave its server up: a second start fails on the held port
  else next.push(`the game is not running${at}: start it for the owner now: ${launch.how}${launch.url ? `; if that shell stops later, check ${launch.url} first: while it answers, the server still runs, so do not start another` : ''}`);
  if (health) next.push(health);
  const ship = refreshTime ? null : await shipReport(projectRoot, project, deps);
  if (ship) next.push(...ship.lines);
  if (!refreshTime) {
    const first = r.text.split('\n').find((l, i) => i > 0 && l.trim()) ?? '';
    const done = !/^Not done yet\b/.test(first);
    // done under a time budget with a lane open says so in its first words, never a bare "is done"
    const isDone = done && r.standing ? `is ${r.standing}` : 'is done';
    const opening = launch.endsWithRun
      ? `${title} ${done ? isDone : 'is not done yet'}: to play it, run ${launch.dev ? `\`${launch.dev}\`` : '<the start command tech/stack.md names>'} in ${projectRoot} and open ${launch.url ?? 'the address it prints'}`
      : `${title} ${done ? `${isDone}${r.standing ? ',' : ''} and running` : 'is not done yet; it runs'} at ${launch.url ?? '<the address the dev server prints>'}`;
    next.push(`your last message to the owner opens with "${opening}", then the note's first line ("${clipText(first, 160)}") and its sections in plain words${launch.running || launch.endsWithRun ? '' : '; start the game first'}`);
  }
  return { ...r, launch, health, ...(ship ? { ship } : {}), next };
}
