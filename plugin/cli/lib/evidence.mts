// Evidence by reference: a wiki citation names the check, not the timestamped folder it last wrote.
//   scenario:<name>          the newest run of pixelriver/scenarios/<name>.json that passed (.pixelriver/scenarios/<ts>/)
//   scenario:<name>/<shot>   that run's screenshot <name>-<shot>.png
//   capture:<name>           the newest file or folder under .pixelriver/ with that name (a playtest script screenshot, a
//                            scenario shot, a .pixelriver/captures/<set>/ folder…); `capture:<set>/<name>` narrows it
//   unit:<test file>[#name]  a unit test file in the project (and the named test in it)
//   browser:<script path>    a standalone browser regression (a Playwright script, or a `pixelriver playtest script` JSON
//                            file, whose newest recorded run must have passed)
//   boot:<script path>       a check of the boot before the playtest kit loads (the same rules as browser:)
//   device:<what>            a physical-hardware check recorded in .pixelriver/device/ (the play window's pad check)
//   owner:<area>             the owner's verdict on that area (pixelriver/wiki/verdicts.md ## Verdicts): accepted
//   perf:<hitch.json>        a `pixelriver perf hitch` report (perf:hitch: the newest) that reads green and is not older
//                            than the last change to the game's files (index.html, src/, public/)
// The kinds are one registry (EVIDENCE_KINDS): a kind is added in one place. A `word:` token PixelRiver does not know is a
// note, never a refusal (unknownKinds).
// A capture whose page (its size, scenario or smoke path in the run's report.json) logged failed requests, console,
// page or uncaught errors, or asset warnings is refused, and so is a file left directly in .pixelriver/ (it belongs in
// .pixelriver/captures/).
// Re-running a check refreshes every citation of it, so citations never go stale. `.pixelriver/scenarios/latest/` keeps the
// newest result of each scenario (report.json plus its screenshots) at a fixed path for the older path style.
// Freshness: a tick can carry the commit it was made at and the files it covers with their content digest
// (freshnessStamp); once a covered file changes, the evidence is historical (freshnessOf).
// Everything here only reads, except updateLatestAlias (the git-ignored .pixelriver/ scratch folder); nothing follows a
// link, and nothing is written through one.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime, localDate } from './dates.mts';
import { assetWarnings } from './page-watch.mts';
import { QUICK_DIRS, toPosix } from './paths.mts';
import { eolNormalized } from './scenario-runs.mts';
// verdicts.mts imports wiki.mts, which imports this module: its functions are only called at run time, never at load
import { areaState, handsOffReason, readVerdicts, verdictsPageRel } from './verdicts.mts';
import { readProject } from './project.mts';
import { grantedProject } from './machine-record.mts';
import { count as countOf } from './output.mts';
import { latestHitch, newestGameChange, scenarioList, skippedHitchScenarios } from './hitch-report.mts';
import { isRecord } from './guards.mts';

export const SCRATCH = '.pixelriver';
export const SCENARIO_RUNS_DIR = path.join(SCRATCH, 'scenarios');
/** The alias folder `pixelriver scenario run` keeps up to date: the newest pass or fail of each scenario. */
export const LATEST_DIR = 'latest';
/**
 * `.pixelriver/` folders that hold no captures (build output, caches, drafts, records, bake-off copies, target-review
 * thumbnails and answers, raw 3D downloads, critic and review packets, feel and device records, feedback bundles, and
 * the quick pictures of `pixelriver look` and `pixelriver playtest step`, which prove nothing about a clean run).
 */
const NOT_CAPTURES = new Set(['preview-build', 'cache', 'drafts', 'assets-meta', 'images-meta', 'tasks', 'pagestage', 'bakeoffs', 'targets', 'models', 'node_modules', 'tmp', 'retired', 'keys', 'critic', 'review', 'feel', 'device', 'feedback', ...QUICK_DIRS]);
const MAX_CAPTURE_ENTRIES = 40_000;
const MAX_CAPTURE_DEPTH = 6;
const MAX_RUNS = 400;

/**
 * `<kind>:<value>` for every registered kind in a text (a trailing full stop is not part of it): `scenario:<name>[/<shot>]`,
 * `capture:<name>[/<more>]`, `unit:<file>[#<test name>]` (a name with spaces in double quotes: `#"hits to kill"`),
 * `browser:<path>`, `boot:<path>`, `device:<what>`, `owner:<area>`, `perf:<hitch.json>`. Never inside a longer token (`foo-scenario:x`, a URL
 * `https://scenario:x`).
 */
const refRe = () => new RegExp(`(?<![\\w.:/\\\\-])(${EVIDENCE_KINDS.map((k) => k.kind).join('|')}):(\\.?[A-Za-z0-9_][\\w.@-]*(?:\\/\\.?[A-Za-z0-9_][\\w.@-]*)*(?:#(?:"[^"\\n]{1,200}"|[\\w.-]+))?)`, 'g');

/** The kinds whose value is a name (no leading dot, no #), and that grammar. */
const NAME_KINDS = new Set(['scenario', 'capture']);
const NAME_VALUE_RE = /^[A-Za-z0-9][\w.-]*(?:\/[A-Za-z0-9][\w.-]*)*/;

/**
 * The evidence references in a text, in order.
 */
export function refsIn(text: string): Array<{ kind: string; value: string; name: string; sub: string | null; raw: string }> {
  const out = [];
  for (const m of String(text ?? '').matchAll(refRe())) {
    let value = m[2].replace(/\.+$/, '');
    // scenario: and capture: take a name (no leading dot, no #): `capture:.pixelriver/playtest/…png` is no reference
    if (NAME_KINDS.has(m[1])) value = (NAME_VALUE_RE.exec(value)?.[0] ?? '').replace(/\.+$/, '');
    if (!value) continue;
    const [name, ...rest] = value.split('/');
    out.push({ kind: m[1], value, name, sub: rest.length ? rest.join('/') : null, raw: `${m[1]}:${value}` });
  }
  return out;
}

/** URL schemes and the like: a `word:` token that is no evidence kind at all. */
const NOT_KINDS = new Set(['http', 'https', 'file', 'data', 'mailto', 'ftp', 'ws', 'wss', 'blob', 'about', 'javascript', 'git', 'ssh']);

/**
 * The `word:value` tokens of an --evidence list whose word is no registered kind (`replay:boss-3`), each with a note: it
 * is taken as written (a measured value such as `fps:60` is fine), never refused. URLs and drive letters are not kinds.
 */
export function unknownKinds(items: string[] | string): Array<{ kind: string; raw: string; note: string }> {
  const known = new Set(EVIDENCE_KINDS.map((k) => k.kind));
  const out = [];
  for (const item of Array.isArray(items) ? items : [items]) {
    for (const t of String(item ?? '').split(/[\s,;()]+/)) {
      const m = /^([A-Za-z][\w-]{1,30}):(\S+)$/.exec(t.replace(/^[`'"]+|[`'".]+$/g, ''));
      if (!m || known.has(m[1].toLowerCase()) || NOT_KINDS.has(m[1].toLowerCase()) || m[2].startsWith('//')) continue;
      out.push({ kind: m[1], raw: m[0], note: `${m[0]}: "${m[1]}:" is no evidence kind PixelRiver checks (it checks ${[...known].map((k) => `${k}:`).join(', ')}), so it is taken as written` });
    }
  }
  return out;
}

const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

function readJson(file: string) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

const mtimeOf = (file: string) => {
  try {
    return lstatSync(file).mtimeMs;
  } catch {
    return null;
  }
};

/**
 * Every scenario run folder under .pixelriver/scenarios/ (not `latest/`, no links) with a report.json, newest first:
 * `{ stamp, rel, dir, at, results: [{ name, status, reason, screenshots: string[] (file names) }] }`.
 */
export function scenarioRuns(projectRoot: string) {
  const base = path.join(projectRoot, SCENARIO_RUNS_DIR);
  if (isLink(path.join(projectRoot, SCRATCH)) || isLink(base)) return [];
  let names;
  try {
    names = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== LATEST_DIR).map((d) => d.name);
  } catch {
    return [];
  }
  names.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  const runs = [];
  for (const stamp of names.slice(0, MAX_RUNS)) {
    const dir = path.join(base, stamp);
    const file = path.join(dir, 'report.json');
    const report = readJson(file);
    if (!isRecord(report) || !Array.isArray(report.results)) continue;
    const results: Array<{ name: string; status: string; reason: string | null; screenshots: string[] }> = (report.results
      .filter((r) => r && typeof r.name === 'string' && r.skipCategory !== 'spec') as Array<Record<string, unknown> & { name: string }>) // the filter keeps the results whose name is a string
      .map((r) => ({
        name: r.name,
        status: typeof r.status === 'string' ? r.status : 'unknown',
        reason: typeof r.reason === 'string' ? r.reason : null,
        screenshots: (Array.isArray(r.screenshots) ? r.screenshots : []).filter((s) => typeof s === 'string').map((s) => path.basename(s.replace(/\\/g, '/'))),
      }));
    runs.push({ stamp, rel: toPosix(path.join(SCENARIO_RUNS_DIR, stamp)), dir, at: mtimeOf(file) ?? 0, results });
  }
  // the folder name is the run's local time; the report's time breaks ties and orders a renamed folder
  return runs.sort((a, b) => b.at - a.at || (a.stamp < b.stamp ? 1 : -1));
}

/** One scenario's outcome in a run: pass when every result of that name in it passed (several with --repeat). */
export function outcomeIn(run: ReturnType<typeof scenarioRuns>[number], name: string) {
  const mine = run.results.filter((r) => r.name === name);
  if (!mine.length) return null;
  if (mine.every((r) => r.status === 'pass')) return 'pass';
  if (mine.some((r) => r.status === 'fail')) return 'fail';
  return mine[0].status;
}

/** One capture entry; its time is read from disk only when it is asked for (a listing holds thousands, a reference asks about one). */
function captureEntry(abs: string, rel: string, base: string, dir: boolean) {
  let at: number | null = null;
  return { rel, base, stem: dir ? base : base.replace(/\.[A-Za-z0-9]{1,8}$/, ''), dir, get at(): number { return (at ??= mtimeOf(abs) ?? 0); } };
}

/**
 * Files and folders under .pixelriver/ that can be captures: `{ rel (from the project root, posix), base, stem, dir, at }`.
 * Build output, caches, drafts, records and bake-off copies are left out; links are not followed.
 */
export function captureEntries(projectRoot: string) {
  const root = path.join(projectRoot, SCRATCH);
  if (isLink(root)) return [];
  const out: Array<ReturnType<typeof captureEntry>> = [];
  const walk = (abs: string, rel: string, depth: number) => {
    let list;
    try {
      list = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of list) {
      if (out.length >= MAX_CAPTURE_ENTRIES) return;
      if (d.isSymbolicLink()) continue;
      if (depth === 0 && NOT_CAPTURES.has(d.name)) continue;
      const childAbs = path.join(abs, d.name);
      const childRel = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) {
        out.push(captureEntry(childAbs, `${SCRATCH}/${childRel}`, d.name, true));
        if (depth < MAX_CAPTURE_DEPTH) walk(childAbs, childRel, depth + 1);
      } else if (d.isFile() && depth > 0) {
        out.push(captureEntry(childAbs, `${SCRATCH}/${childRel}`, d.name, false));
      }
    }
  };
  walk(root, '', 0);
  return out;
}

/**
 * A lazy view of the evidence under a project's .pixelriver/ (read at most once per lint).
 */
export function evidenceIndex(projectRoot: string | null) {
  let runs: ReturnType<typeof scenarioRuns> | null = null;
  let captures: ReturnType<typeof captureEntries> | null = null;
  let loose: string[] | null = null;
  let latest: ReturnType<typeof readLatest> | undefined;
  const reports = new Map();
  return {
    root: projectRoot,
    /** A fresh clone has no .pixelriver/: references cannot be checked there. */
    hasScratch: () => Boolean(projectRoot) && existsSync(path.join(projectRoot!, SCRATCH)),
    runs: () => (runs ??= projectRoot ? scenarioRuns(projectRoot) : []),
    captures: () => (captures ??= projectRoot ? captureEntries(projectRoot) : []),
    /** Files directly in .pixelriver/ (never captures). */
    looseFiles: () => (loose ??= projectRoot ? looseScratchFiles(projectRoot) : []),
    latest: () => (latest === undefined ? (latest = projectRoot ? readLatest(projectRoot) : null) : latest),
    /** A run's report.json (rel from the project root), read once; null when missing or not JSON. */
    report: (rel: string) => {
      if (!reports.has(rel)) reports.set(rel, projectRoot && !isLink(path.join(projectRoot, ...rel.split('/'))) ? readJson(path.join(projectRoot, ...rel.split('/'))) : null);
      return reports.get(rel);
    },
  };
}

/** The names of the files directly in .pixelriver/ (not followed through links). */
function looseScratchFiles(projectRoot: string) {
  const root = path.join(projectRoot, SCRATCH);
  if (isLink(root)) return [];
  try {
    return readdirSync(root, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name);
  } catch {
    return [];
  }
}

/** The report.json of the run that wrote a capture: in its folder, or up to 3 folders above it inside .pixelriver/. */
function reportFor(index: ReturnType<typeof evidenceIndex>, entry: ReturnType<typeof captureEntries>[number]) {
  const parts = entry.rel.split('/');
  const dirs = entry.dir ? [parts] : [];
  for (let n = parts.length - 1; n >= 2 && dirs.length < 4; n--) dirs.push(parts.slice(0, n));
  for (const d of dirs) {
    const rel = [...d, 'report.json'].join('/');
    const data = index.report?.(rel);
    if (data && typeof data === 'object') return { rel, data };
  }
  return null;
}

const listOf = (v: unknown) => (Array.isArray(v) ? v : []);

/** The block of a report (a size, a scenario result, a smoke path) whose screenshots include a file name, or null. */
function blockListing(data: Record<string, unknown>, base: string) {
  const smoke = data.smoke && typeof data.smoke === 'object' ? Object.values(data.smoke) : [];
  const blocks = [...listOf(data.sizes), ...listOf(data.results), ...smoke].filter((b) => b && typeof b === 'object');
  const want = String(base).toLowerCase();
  return blocks.find((b) => listOf(b.screenshots).some((s) => typeof s === 'string' && path.basename(s.replace(/\\/g, '/')).toLowerCase() === want)) ?? null;
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pathOf = (u: string) => {
  try {
    return new URL(u).pathname;
  } catch {
    return String(u);
  }
};

/**
 * Why a capture is not clean evidence: the run that wrote it (its report.json) logged failed requests, console or page
 * errors, or asset and animation warnings, or a scenario failed its "no uncaught errors" expectation (errors the kit
 * caught). For a file, the report block that lists it (a size, a scenario result, a smoke path) is read when there is
 * one, else the whole run. A copy in .pixelriver/scenarios/latest/ is judged by the run that wrote it (its entry's
 * `run`), and refused when that scenario failed there, when that run's report is gone or unreadable, or when no entry
 * lists the file: a copy whose run cannot be read is never clean. Null when it is clean or there is no report to read.
 */
export function captureDirt(index: ReturnType<typeof evidenceIndex>, entry: ReturnType<typeof captureEntries>[number]) {
  let found = reportFor(index, entry);
  if (!found) return null;
  if (found.data.latest === true) {
    // latest/report.json keeps only each scenario's status and run: the run's own report holds what its page logged
    if (entry.dir) return null;
    const alias = blockListing(found.data, entry.base);
    if (!alias) return `${entry.rel} is listed by no scenario in ${found.rel}, so the run that wrote it cannot be checked: run the scenario again and cite scenario:<name>/<shot>`;
    if (alias.status === 'fail') return `${entry.rel} is a copy from a failed run of scenario "${alias.name}"${typeof alias.run === 'string' ? ` (${alias.run})` : ''}${typeof alias.reason === 'string' ? `: ${alias.reason.slice(0, 120)}` : ''}. Fix it, run it again and cite scenario:${alias.name}/<shot>`;
    const runRel = typeof alias.run === 'string' && insideProject(index.root, alias.run) ? `${toPosix(alias.run).replace(/\/+$/, '')}/report.json` : null;
    const data = runRel ? index.report?.(runRel) : null;
    if (!data || typeof data !== 'object') {
      return `${entry.rel} is a copy, and the run that wrote it (${typeof alias.run === 'string' ? alias.run : 'not recorded'}) is gone: run the scenario again and cite scenario:${alias.name}/<shot>`;
    }
    found = { rel: runRel!, data };
  }
  const { data } = found;
  const mine = entry.dir ? null : blockListing(data, entry.base);
  const src = mine ?? data;
  const failed = listOf(src.failedRequests);
  const consoleErrors = listOf(src.consoleErrors);
  const pageErrors = listOf(src.pageErrors);
  const assets = assetWarnings(listOf(src.consoleWarnings).filter((w) => typeof w?.text === 'string'));
  const parts = [];
  if (failed.length) parts.push(`${plural(failed.length, 'failed request')} (${failed.slice(0, 3).map((f) => `${f.status ? `HTTP ${f.status}` : f.error ?? 'failed'} ${pathOf(f.url)}`).join(', ')}${failed.length > 3 ? ', …' : ''})`);
  if (pageErrors.length) parts.push(`${plural(pageErrors.length, 'page error')} (${String(pageErrors[0]).slice(0, 120)})`);
  const uncaught = pageErrors.length ? null : listOf(src.expectations).find((e) => e?.expectation === 'no uncaught errors' && e.ok === false);
  if (uncaught) parts.push(`uncaught errors (${String(uncaught.observed ?? '').slice(0, 120)})`);
  if (consoleErrors.length) parts.push(`${plural(consoleErrors.length, 'console error')} (${String(consoleErrors[0]).slice(0, 120)})`);
  if (assets.length) parts.push(`${plural(assets.length, 'asset/animation warning')} (${assets[0].text.slice(0, 120)})`);
  if (!parts.length) return null;
  return `the run that wrote ${entry.rel} was not clean: ${parts.join(', ')} (${found.rel}). Fix them, capture again and cite the new capture`;
}

/** The newest-first runs that include a scenario. */
const runsOf = (index: ReturnType<typeof evidenceIndex>, name: string) => index.runs().filter((r) => r.results.some((x) => x.name === name));

/**
 * Resolve one reference. `ok`: it names evidence that exists (`file`: what to open, from the project root; `at`: its
 * time in ms; `stale`: why a newer result undercuts it, else null). Not ok: `reason` says what is missing and how to
 * make it.
 */
export function resolveRef(index: ReturnType<typeof evidenceIndex>, ref: { kind: string; value: string; name: string; sub: string | null; raw: string }): { ok: true; file: string; at: number; run?: string; note?: string; stale: string | null; reason?: undefined } | { ok: false; reason: string; file?: undefined; at?: undefined; run?: undefined; note?: undefined; stale?: undefined } {
  const kind = kindOf(ref.kind);
  if (!kind) return { ok: false, reason: `"${ref.kind}:" is no evidence kind PixelRiver checks` };
  const r = kind.resolve(index.root, ref.value, { index, ref });
  if (r.ok) return { stale: null, at: 0, ...r, file: r.file ?? null };
  return r;
}

/** The registry entry of a kind, or null. */
export const kindOf = (kind: unknown) => EVIDENCE_KINDS.find((k) => k.kind === String(kind ?? '').toLowerCase()) ?? null;

/** A project-relative path that stays inside the project and passes through no link: its absolute path, or null. */
function insideProject(root: string | null, rel: unknown) {
  if (!root) return null;
  const clean = String(rel ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!clean || path.isAbsolute(clean) || /^[A-Za-z]:/.test(clean) || clean.split('/').includes('..')) return null;
  const parts = clean.split('/');
  for (let i = 1; i <= parts.length; i++) if (isLink(path.join(root, ...parts.slice(0, i)))) return null;
  return path.join(root, ...parts);
}

const isFile = (abs: string) => {
  try {
    return statSync(abs).isFile();
  } catch {
    return false;
  }
};

/**
 * unit:<test file>[#<test name>]: the file exists in the project, and the named test is in it (its name in the file's
 * text, case, spaces, dashes and underscores ignored; a quoted name `#"hits to kill"` is read without its quotes).
 * PixelRiver keeps no record of unit runs, so the note says the run is the builder's to show.
 */
function resolveUnit(root: string | null, value: string) {
  const hash = value.indexOf('#');
  const file = hash < 0 ? value : value.slice(0, hash);
  const name = hash < 0 ? null : value.slice(hash + 1).trim().replace(/^"([\s\S]*)"$/, '$1').trim();
  const abs = insideProject(root, file);
  if (!abs || !isFile(abs)) return { ok: false, reason: `no test file ${file} in the project: give the path from the game's folder (unit:tests/combat.test.ts#hits-to-kill, or #"hits to kill")` };
  if (name) {
    const flat = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
    let text = '';
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      text = '';
    }
    if (!flat(text).includes(flat(name))) return { ok: false, reason: `${file} has no test named "${name}" (the name as it is written in the test, after #)` };
  }
  return { ok: true, file: toPosix(file), at: mtimeOf(abs) ?? 0, note: `unit:${value}: the test exists; PixelRiver records no unit runs, so run it before you tick` };
}

/**
 * browser:<script> and boot:<script>: the script exists in the project. When it is a `pixelriver playtest script` JSON file,
 * its newest recorded run (.pixelriver/playtest/<ts>/report.json naming it) must have passed; a standalone script (a
 * Playwright .mjs) has no run PixelRiver records, which the note says.
 */
function resolveScript(kind: string) {
  return (root: string | null, value: string, { index }: { index?: ReturnType<typeof evidenceIndex> } = {}) => {
    const abs = insideProject(root, value);
    if (!abs || !isFile(abs)) return { ok: false, reason: `no script ${value} in the project: give the path from the game's folder (${kind}:tests/${kind === 'boot' ? 'boot-before-kit' : 'resize-during-load'}.mjs)` };
    const rel = toPosix(value.replace(/^\.\//, ''));
    if (/\.json$/i.test(rel)) {
      const runs = playtestRunsOf(index, rel);
      if (runs.length && runs[0].ok === false) return { ok: false, reason: `the newest run of ${rel} (${runs[0].rel}) failed: fix the game, run it again (pixelriver playtest script ${rel}), then cite it` };
      if (runs.length) return { ok: true, file: rel, at: runs[0].at, run: runs[0].rel };
      return { ok: true, file: rel, at: mtimeOf(abs) ?? 0, note: `${kind}:${value}: no recorded run of it under ${SCRATCH}/playtest/ (pixelriver playtest script ${rel} records one)` };
    }
    return { ok: true, file: rel, at: mtimeOf(abs) ?? 0, note: `${kind}:${value}: a standalone script; PixelRiver records no run of it, so run it before you tick` };
  };
}

/** The newest-first `pixelriver playtest script` runs of one script file: `{ rel, at, ok }` (report.json `script` names it). */
function playtestRunsOf(index: ReturnType<typeof evidenceIndex> | undefined, rel: string) {
  const root = index?.root;
  if (!root) return [];
  const base = path.join(root, SCRATCH, 'playtest');
  if (isLink(path.join(root, SCRATCH)) || isLink(base)) return [];
  let names = [];
  try {
    names = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
  const want = rel.toLowerCase();
  const out = [];
  for (const stamp of names.sort().reverse().slice(0, MAX_RUNS)) {
    const file = path.join(base, stamp, 'report.json');
    const data = index!.report?.(`${SCRATCH}/playtest/${stamp}/report.json`) ?? readJson(file);
    const script = typeof data?.script === 'string' ? data.script.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase() : null;
    if (!script || !(script === want || script.endsWith(`/${want}`) || want.endsWith(`/${script}`))) continue;
    out.push({ rel: `${SCRATCH}/playtest/${stamp}`, at: mtimeOf(file) ?? 0, ok: data.ok !== false });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Where physical-device checks are recorded (the play window's 20-second pad check writes one JSON file per check). */
export const DEVICE_DIR = path.join(SCRATCH, 'device');
/** device: values that name no record, only "the newest check". */
const ANY_DEVICE = new Set(['latest', 'newest', 'pad', 'gamepad', 'controller', 'check', 'pad-check']);

/**
 * device:<what>: a record in .pixelriver/device/: the file <what>.json, else the newest whose name holds <what>, else (a
 * generic word: pad, gamepad, latest…) the newest. A record that says it failed (`pass`/`ok` false, `result` fail) is
 * refused.
 */
function resolveDevice(root: string | null, value: string) {
  const dir = root ? path.join(root, DEVICE_DIR) : null;
  if (!dir || isLink(path.join(root!, SCRATCH)) || isLink(dir)) return { ok: false, reason: noDevice(value) };
  let files: Array<{ name: string; at: number }> = [];
  try {
    files = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile() && /\.json$/i.test(d.name)).map((d) => ({ name: d.name, at: mtimeOf(path.join(dir, d.name)) ?? 0 }));
  } catch {
    files = [];
  }
  files.sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
  const want = value.toLowerCase();
  const stem = (n: string) => n.replace(/\.json$/i, '').toLowerCase();
  const hit = files.find((f) => stem(f.name) === want) ?? files.find((f) => stem(f.name).includes(want)) ?? (ANY_DEVICE.has(want) ? files[0] : null);
  if (!hit) return { ok: false, reason: noDevice(value, files.length) };
  const data = readJson(path.join(dir, hit.name));
  const rel = `${toPosix(DEVICE_DIR)}/${hit.name}`;
  if (!data || typeof data !== 'object') return { ok: false, reason: `${rel} is not a JSON record: run the device check again` };
  const failed = data.pass === false || data.ok === false || /^fail/i.test(String(data.result ?? data.status ?? ''));
  if (failed) return { ok: false, reason: `${rel} records a failed device check${typeof data.reason === 'string' ? ` (${data.reason.slice(0, 120)})` : ''}: fix it and run the check again` };
  return { ok: true, file: rel, at: hit.at };
}

const noDevice = (value: string, count = 0) => `no physical-device check "${value}" in ${toPosix(DEVICE_DIR)}/${count ? ` (it has ${countOf(count, 'other record')})` : ''}: the play window's pad check records one (pixelriver play, then the 20-second button check); cite device:<its file name>, or device:pad for the newest`;

/**
 * owner:<area>: the owner's verdicts (verdicts.mts: pixelriver/wiki/verdicts.md ## Verdicts) say the area is accepted: its
 * last verdict is "accepted". Rejected, mixed, skipped or never judged is no evidence (the reason says which, with the
 * owner's words).
 */
function resolveOwner(root: string | null, value: string) {
  const area = value.trim();
  const verdicts = root ? readVerdicts(root) : [];
  const page = root ? verdictsPageRel(root) : 'pixelriver/wiki/verdicts.md';
  if (!verdicts.length) return { ok: false, reason: `no owner verdict is recorded (${page} ## Verdicts): ask the owner, then pixelriver wiki verdict "<their words>" --on ${area} --verdict accepted|rejected|mixed` };
  const s = areaState(verdicts, area);
  const words = s.last?.words ? ` ("${String(s.last.words).slice(0, 120)}")` : '';
  if (s.state === 'accepted') return { ok: true, file: page, at: Date.parse(s.last?.when ?? '') || 0 };
  const nobody = s.state === 'skipped' || s.state === 'unjudged' ? noOwnerHint(root) : '';
  if (s.state === 'unjudged') return { ok: false, reason: `the owner has not judged "${area}" (areas judged: ${[...new Set(verdicts.map((v) => v.area))].slice(0, 8).join(', ')})${nobody}` };
  return { ok: false, reason: `the owner's last verdict on "${area}" is ${s.state}${words}: ${s.state === 'skipped' ? 'it was not judged by the owner' : 'act on it and ask again'}${nobody}` };
}

/**
 * In a hands-off build (or an unattended run) no owner judges anything, so an owner checkpoint task has no owner:<area>
 * evidence: the form that closes it instead, else ''.
 */
function noOwnerHint(root: string | null) {
  let project: Record<string, unknown> | null = null;
  try {
    // a hands-off build only where the user gave that yes (machine-record.mts)
    project = root ? grantedProject(root, readProject(root)) : null;
  } catch {
    project = null; // no readable project: no hands-off build to name
  }
  const nobody = handsOffReason(project);
  return nobody ? `. This is ${nobody}: no owner judges it, so an owner checkpoint task has no owner: evidence; the feel contract and the bot runs stand in. Record the task as not judged: pixelriver wiki tick plan.md "<task>" --gap "hands-off build: not judged by the owner"` : '';
}

/** Where `pixelriver perf hitch` writes its reports (.pixelriver/perf/<ts>/hitch.json). */
const PERF_DIR = `${SCRATCH}/perf`;
const PERF_HOW = 'run pixelriver perf hitch on the current build, then cite perf:hitch (the newest report) or perf:<its hitch.json>';

/** A hitch report's verdict in words, for a reason. */
const verdictWords = (v: unknown) => (v === 'not-green' ? 'NOT green' : v === 'not-measured' ? 'not measured (a software or unknown renderer: frame times not measured against the budgets)' : `"${String(v).slice(0, 40)}"`);

/**
 * perf:<hitch.json> (a report path, or its run folder) or perf:hitch (the newest report): a `pixelriver perf hitch` report
 * that reads green and is not older than the last change to the game's files (index.html, src/, public/: the rule lint
 * hitch-stale uses). A citation of an older green report while the newest one is not green is stale. A --prod run that
 * left the game's hitch scenarios out never stands for them: perf:hitch reads the newest report that played them (none:
 * refused), and a cited --prod report carries a note that it proves nothing about them.
 */
function resolvePerf(root: string | null, value: string) {
  if (!root) return { ok: false, reason: 'no project folder to look in' };
  const newest = latestHitch(root);
  let rel: string;
  let at: number;
  let report: unknown;
  if (value === 'hitch' || value === 'latest') {
    if (!newest) return { ok: false, reason: `no perf hitch report in ${PERF_DIR}/: ${PERF_HOW}` };
    // a --prod run left the game's hitch scenarios out: perf:hitch is the newest report that played them, and with none
    // there is no report that stands for the game
    if (newest.unplayed && newest.report?.verdict === 'green') return { ok: false, reason: `no perf hitch report played the hitch scenarios ${scenarioList(newest.unplayed)}: the newest (${newest.file}) is a --prod run (boot, the title and Play only): run pixelriver perf hitch without --prod, then cite perf:hitch` };
    ({ file: rel, at, report } = newest);
  } else {
    const abs0 = insideProject(root, value);
    if (!abs0) return { ok: false, reason: `${value} is not a path inside the project: ${PERF_HOW}` };
    let abs = abs0;
    try {
      if (statSync(abs0).isDirectory()) abs = path.join(abs0, 'hitch.json');
    } catch {
      return { ok: false, reason: `no such report (${value}): ${PERF_HOW}` };
    }
    rel = toPosix(path.relative(root, abs));
    if (!rel.startsWith(`${PERF_DIR}/`) || path.basename(abs) !== 'hitch.json') return { ok: false, reason: `${rel} is not a perf hitch report (${PERF_DIR}/<time>/hitch.json): ${PERF_HOW}` };
    const t = mtimeOf(abs);
    if (t === null) return { ok: false, reason: `no such report (${rel}): ${PERF_HOW}` };
    at = t;
    report = readJson(abs);
    if (report === null) return { ok: false, reason: `${rel} is not readable JSON: ${PERF_HOW}` };
  }
  const verdict = report !== null && typeof report === 'object' && 'verdict' in report ? report.verdict : undefined;
  if (verdict !== 'green') {
    const failures = report !== null && typeof report === 'object' && 'failures' in report && Array.isArray(report.failures) ? report.failures.filter((f): f is string => typeof f === 'string') : [];
    return { ok: false, reason: `${rel} is ${verdict === undefined ? 'no hitch report (no verdict in it)' : verdictWords(verdict)}${failures.length ? ` (${failures[0].slice(0, 160)})` : ''}: fix what it names, then ${PERF_HOW}` };
  }
  const change = newestGameChange(root);
  if (change && change.at > at) return { ok: false, reason: `${rel} (${shortTime(at)}) is older than the last game change (${change.file}, ${shortTime(change.at)}), so it measured an older build: ${PERF_HOW}` };
  const stale = newest && newest.file !== rel && newest.at > at && newest.report?.verdict !== 'green' ? `the newest hitch report (${newest.file}, ${shortTime(newest.at)}) is ${verdictWords(newest.report?.verdict)}` : null;
  // a cited --prod run times boot, the title and Play only; perf:hitch past a newer --prod run reads an older report
  const skipped = skippedHitchScenarios(report);
  const note = skipped.length
    ? `perf:${value}: a --prod run (boot, the title and Play only): the hitch scenarios ${scenarioList(skipped)} were not played, so it proves nothing about them (pixelriver perf hitch without --prod plays them)`
    : rel === newest?.file && newest.skippedNewer ? `perf:${value}: ${rel}, the newest report that played the hitch scenarios (the newer ${newest.skippedNewer.file} is a --prod run without them)` : null;
  return { ok: true, file: rel, at, stale, ...(note ? { note } : {}) };
}

// ---------------------------------------------------------------------------------------------
// The registry: one entry per kind. `resolve(root, value, { index, ref })` answers `{ ok: true, file, at, stale?, run?,
// note? }` or `{ ok: false, reason }`; `scratch`: it reads .pixelriver/, so a fresh clone (no .pixelriver/) cannot check
// it. A new kind is one entry here (and its example).

export type EvidenceKind = { kind: string, scratch: boolean, example: string, describe: string,
  resolve: (root: string|null, value: string, ctx?: { index?: ReturnType<typeof evidenceIndex>, ref?: Parameters<typeof resolveRef>[1] }) => any };

export const EVIDENCE_KINDS: ReadonlyArray<EvidenceKind> = Object.freeze<EvidenceKind[]>([
  { kind: 'scenario', scratch: true, example: 'scenario:boss-win', describe: 'the newest passing run of pixelriver/scenarios/<name>.json (scenario:<name>/<shot>: its screenshot)', resolve: (root, value, { index, ref } = {}) => resolveScenario(index ?? evidenceIndex(root), ref ?? splitRef('scenario', value)) },
  { kind: 'capture', scratch: true, example: 'capture:r2/title-portrait', describe: 'the newest clean file or folder under .pixelriver/ with that name', resolve: (root, value, { index, ref } = {}) => resolveCapture(index ?? evidenceIndex(root), ref ?? splitRef('capture', value)) },
  { kind: 'unit', scratch: false, example: 'unit:tests/combat.test.ts#hits-to-kill', describe: 'a unit test file (and the named test in it)', resolve: resolveUnit },
  { kind: 'browser', scratch: false, example: 'browser:tests/resize-during-load.mjs', describe: 'a standalone browser regression script (a pixelriver playtest script JSON file: its newest run passed)', resolve: resolveScript('browser') },
  { kind: 'boot', scratch: false, example: 'boot:tests/boot-before-kit.mjs', describe: 'a check of the boot before the playtest kit loads', resolve: resolveScript('boot') },
  { kind: 'device', scratch: true, example: 'device:pad', describe: 'a physical-hardware check recorded in .pixelriver/device/', resolve: resolveDevice },
  { kind: 'owner', scratch: false, example: 'owner:core-loop', describe: "the owner's last verdict on that area is accepted (pixelriver/wiki/verdicts.md)", resolve: resolveOwner },
  { kind: 'perf', scratch: true, example: 'perf:hitch', describe: 'a green pixelriver perf hitch report not older than the last game change (perf:hitch: the newest; perf:<its hitch.json>)', resolve: resolvePerf },
]);

/** A ref object for a kind and value (what refsIn makes): `scenario:boss/end` has the name boss and the sub end. */
export function splitRef(kind: string, value: string) {
  const [name, ...rest] = String(value).split('/');
  return { kind, value, name, sub: rest.length ? rest.join('/') : null, raw: `${kind}:${value}` };
}

// ---------------------------------------------------------------------------------------------
// Freshness: "(as of <sha>; covers: <file>, <file> #<digest>)" on a tick. The digest is the covered files' content
// (line endings normalized, a missing file counts as missing), so a change shows whether it is committed or not.

/** The stamp in an item's text: group 1 the commit, group 2 the covered files, group 3 the digest. */
export const STAMP_RE = /\(as of ([0-9a-f]{7,40})(?:;\s*covers:\s*([^()#]*?)\s*#([0-9a-f]{8,40}))?\)/i;

/** Files read for one covered folder at most (a folder such as src/combat/ is every file under it). */
const MAX_COVERED_FILES = 2000;

/** A covered path's files: itself, or every file under a folder (no links, no node_modules), project-relative. */
function coveredFiles(projectRoot: string, rel: string) {
  const abs = insideProject(projectRoot, rel);
  if (!abs) return [];
  let st;
  try {
    st = statSync(abs);
  } catch {
    return [];
  }
  if (st.isFile()) return [rel];
  if (!st.isDirectory()) return [];
  const out: string[] = [];
  const walk = (dir: string, prefix: string) => {
    let list = [];
    try {
      list = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of list.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (out.length >= MAX_COVERED_FILES || d.isSymbolicLink() || d.name === 'node_modules' || d.name === '.git') continue;
      if (d.isDirectory()) walk(path.join(dir, d.name), `${prefix}${d.name}/`);
      else if (d.isFile()) out.push(`${prefix}${d.name}`);
    }
  };
  walk(abs, `${rel.replace(/\/+$/, '')}/`);
  return out;
}

/**
 * A covered file's bytes for the digest: a text file with CR LF line endings as LF, a binary one as it is (the rule the
 * scenario hashes use). Text bytes are what the UTF-8 text always hashed as.
 */
const digestBytes = (abs: string) => eolNormalized(readFileSync(abs), abs);

/** coversDigest answers already worked out in this process, by every covered file's path, size and mtime. */
const digestMemo = new Map();
const MAX_DIGEST_MEMO = 2000;
/** A file changed this recently is never memoized: two writes inside one clock tick keep the same mtime and size. */
const RACY_MS = 3000;

/**
 * The covered paths' content digest: sha1 over each file's path and content (text with LF line endings, binary files
 * byte for byte; a folder is every file under it; a missing path counts as missing), 12 hex characters. Memoized per
 * process by each file's absolute path, size and mtime (lint and pixelriver status re-check every stamped tick).
 */
export function coversDigest(projectRoot: string, paths: Iterable<string>) {
  const groups = [...paths].map((x) => toPosix(x).replace(/^\.\//, '')).sort().map((p) => ({ p, files: coveredFiles(projectRoot, p) }));
  const now = Date.now();
  let racy = false;
  const key = groups.map(({ p, files }) => `${p}\u0001${files.map((f) => {
    const abs = path.join(projectRoot, ...f.split('/'));
    try {
      const st = statSync(abs);
      if (now - st.mtimeMs < RACY_MS) racy = true;
      return `${abs}\u0002${st.size}\u0002${st.mtimeMs}`;
    } catch {
      racy = true;
      return abs;
    }
  }).join('\u0001')}`).join('\u0000');
  const known = digestMemo.get(key);
  if (known) return known;
  const h = createHash('sha1');
  for (const { p, files } of groups) {
    if (!files.length) h.update(`${p}\u0000missing\u0000`);
    for (const f of files) {
      let body = null;
      try {
        body = digestBytes(path.join(projectRoot, ...f.split('/')));
      } catch {
        body = null;
      }
      h.update(`${f}\u0000`);
      h.update(body ?? '\u0000unreadable');
      h.update('\u0000');
    }
  }
  const digest = h.digest('hex').slice(0, 12);
  if (!racy) {
    if (digestMemo.size >= MAX_DIGEST_MEMO) digestMemo.clear();
    digestMemo.set(key, digest);
  }
  return digest;
}

/**
 * The freshness stamp for a tick: `(as of <sha>)`, plus `; covers: a, b #<digest>` when it names covered paths (files,
 * or folders: every file under them). Null with no commit.
 */
export function freshnessStamp(projectRoot: string, { commit, covers = [] }: { commit: string | null; covers?: string[] }) {
  if (!commit) return null;
  const list = [...new Set(covers.map((c) => toPosix(String(c).trim()).replace(/^\.\//, '').replace(/\/+$/, '')).filter(Boolean))];
  return list.length ? `(as of ${commit.slice(0, 7)}; covers: ${list.join(', ')} #${coversDigest(projectRoot, list)})` : `(as of ${commit.slice(0, 7)})`;
}

/**
 * Whether a stamped item's evidence still covers today's files: `{ commit, covers, historical }` (`historical`: a
 * covered file changed since the tick), or null when the text has no stamp with covered files.
 */
export function freshnessOf(projectRoot: string, text: string) {
  const m = STAMP_RE.exec(String(text ?? ''));
  if (!m || !m[2]) return null;
  const covers = m[2].split(',').map((s) => s.trim()).filter(Boolean);
  if (!covers.length) return null;
  return { commit: m[1], covers, digest: m[3], historical: coversDigest(projectRoot, covers) !== m[3].toLowerCase() };
}

function resolveScenario(index: ReturnType<typeof evidenceIndex>, ref: Parameters<typeof resolveRef>[1]) {
  const runs = runsOf(index, ref.name);
  if (!runs.length) return { ok: false, reason: `no run of scenario "${ref.name}" in ${SCRATCH}/scenarios/ (pixelriver scenario run --name ${ref.name})` };
  const passed = runs.find((r) => outcomeIn(r, ref.name) === 'pass');
  if (!passed) return { ok: false, reason: `scenario "${ref.name}" has no passing run (newest: ${runs[0].stamp}, ${outcomeIn(runs[0], ref.name)})` };
  const newest = runs[0];
  const stale = newest !== passed && outcomeIn(newest, ref.name) === 'fail' ? `its newest run (${newest.stamp}) failed after the pass of ${passed.stamp}` : null;
  if (!ref.sub) return { ok: true, file: `${passed.rel}/report.json`, at: passed.at, run: passed.rel, stale };
  const shots = passed.results.filter((x) => x.name === ref.name).flatMap((x) => x.screenshots);
  const want = ref.sub.replace(/\.png$/i, '');
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${esc(ref.name)}-(?:r\\d+-)?${esc(want)}\\.png$`, 'i');
  const shot = [...shots].reverse().find((s) => re.test(s)) ?? null;
  if (!shot || !existsSync(path.join(passed.dir, shot))) {
    return { ok: false, reason: `the newest passing run of "${ref.name}" (${passed.stamp}) has no screenshot "${want}"${shots.length ? ` (it has ${shots.map((s) => s.replace(new RegExp(`^${esc(ref.name)}-`), '').replace(/\.png$/i, '')).slice(0, 6).join(', ')})` : ''}` };
  }
  return { ok: true, file: `${passed.rel}/${shot}`, at: mtimeOf(path.join(passed.dir, shot)) ?? passed.at, run: passed.rel, stale };
}

function resolveCapture(index: ReturnType<typeof evidenceIndex>, ref: Parameters<typeof resolveRef>[1]) {
  const want = ref.value.toLowerCase();
  const hasExt = /\.[A-Za-z0-9]{1,8}$/.test(ref.value);
  const tail = (rel: string) => rel.toLowerCase();
  const matches = index.captures().filter((e) => {
    const rel = tail(e.rel);
    if (rel.endsWith(`/${want}`)) return true;
    if (e.dir || hasExt) return false;
    const stemRel = rel.slice(0, rel.length - e.base.length) + e.stem.toLowerCase();
    return stemRel.endsWith(`/${want}`);
  });
  if (!matches.length) {
    // a file left directly in .pixelriver/ (a hand-saved sweep log, a screenshot) exists but is not evidence: say where it goes
    const loose = ref.sub ? null : (index.looseFiles?.() ?? []).find((n) => n.toLowerCase() === want || (!hasExt && n.replace(/\.[A-Za-z0-9]{1,8}$/, '').toLowerCase() === want));
    if (loose) {
      const stem = loose.replace(/\.[A-Za-z0-9]{1,8}$/, '');
      return { ok: false, reason: `${SCRATCH}/${loose} is directly in ${SCRATCH}/, and files directly in ${SCRATCH}/ are not evidence: move it into ${SCRATCH}/captures/ (${SCRATCH}/captures/${loose}), then cite capture:${stem}` };
    }
    return { ok: false, reason: `nothing named "${ref.value}" under ${SCRATCH}/ (a playtest script or scenario screenshot, or a ${SCRATCH}/captures/ file or folder): capture it again, then cite it` };
  }
  const best = matches.reduce((a, b) => (b.at > a.at || (b.at === a.at && b.rel > a.rel) ? b : a));
  // a capture from a run that logged failed requests, errors or asset warnings is refused: a 404 behind a screenshot is no evidence
  const dirt = captureDirt(index, best);
  if (dirt) return { ok: false, reason: dirt, dirty: true };
  return { ok: true, file: best.rel, at: best.at, stale: null };
}

// ---------------------------------------------------------------------------------------------
// .pixelriver/scenarios/latest/: the newest pass or fail of each scenario, at a path that never changes.

/** One scenario's entry in latest/report.json, as updateLatestAlias writes it. */
export type LatestEntry = { name: string; file?: string; proves?: string; status: 'pass' | 'fail'; reason?: string; run: string; at: string; screenshots: string[] };
/** latest/report.json, as updateLatestAlias writes it. */
export type LatestReport = { latest: true; note: string; updated: string; results: LatestEntry[] };

/** latest/report.json, or null. */
export function readLatest(projectRoot: string): LatestReport | null {
  const dir = path.join(projectRoot, SCENARIO_RUNS_DIR, LATEST_DIR);
  if (isLink(dir)) return null;
  const data = readJson(path.join(dir, 'report.json'));
  // the check proves only that results is an array: its entries are read as updateLatestAlias writes them, unchecked
  return data && Array.isArray(data.results) ? (data as LatestReport) : null;
}

/** Which scenario a file in latest/ belongs to, and its status there (for a cited `.pixelriver/scenarios/latest/<file>`). */
export function latestEntryFor(latest: ReturnType<typeof readLatest>, fileName: unknown) {
  const base = String(fileName).toLowerCase();
  return (latest?.results ?? []).find((r) => (r.screenshots ?? []).some((s: unknown) => String(s).toLowerCase() === base)) ?? null;
}

/**
 * After a scenario run whose report went to `.pixelriver/scenarios/<ts>/`, copy each scenario's newest pass or fail (its
 * screenshots, under the same names) into `.pixelriver/scenarios/latest/` and update latest/report.json. A skipped result
 * (environment) keeps the scenario's earlier entry. Best effort: it never fails the run; returns the names updated,
 * or null when nothing was done.
 */
export function updateLatestAlias(projectRoot: string, report: { outDir: string; results: any[] }, { now = new Date() }: { now?: Date } = {}) {
  try {
    const base = path.join(projectRoot, SCENARIO_RUNS_DIR);
    if (!report?.outDir || path.resolve(path.dirname(report.outDir)) !== path.resolve(base)) return null; // a custom --out
    if (isLink(path.join(projectRoot, SCRATCH)) || isLink(base)) return null;
    const dir = path.join(base, LATEST_DIR);
    if (isLink(dir)) return null;
    mkdirSync(dir, { recursive: true });
    const before = readLatest(projectRoot);
    const entries = new Map((before?.results ?? []).filter((r) => r && typeof r.name === 'string').map((r) => [r.name, r]));
    const byName = new Map();
    for (const r of report.results ?? []) {
      if (!r || typeof r.name !== 'string' || r.skipCategory === 'spec' || (r.status !== 'pass' && r.status !== 'fail')) continue;
      if (!byName.has(r.name)) byName.set(r.name, []);
      byName.get(r.name).push(r);
    }
    const run = toPosix(path.relative(projectRoot, report.outDir));
    const updated = [];
    for (const [name, list] of byName) {
      const old = entries.get(name);
      for (const s of old?.screenshots ?? []) {
        const f = path.join(dir, path.basename(String(s)));
        if (path.dirname(f) === dir && !isLink(f)) rmSync(f, { force: true });
      }
      const last = list.at(-1);
      const shots = [];
      for (const abs of last.screenshots ?? []) {
        if (typeof abs !== 'string') continue;
        const name2 = path.basename(abs.replace(/\\/g, '/'));
        const from = path.isAbsolute(abs) ? abs : path.join(report.outDir, name2);
        // never written through a link left in latest/
        if (isLink(path.join(dir, name2))) continue;
        try {
          copyFileSync(from, path.join(dir, name2));
          shots.push(name2);
        } catch {
          // a screenshot that could not be copied is left out
        }
      }
      entries.set(name, {
        name,
        ...(last.file ? { file: last.file } : {}),
        ...(last.proves ? { proves: last.proves } : {}),
        status: list.every((x: { status?: unknown }) => x.status === 'pass') ? 'pass' : 'fail',
        ...(last.reason ? { reason: String(last.reason).slice(0, 300) } : {}),
        run,
        at: isoDateTime(now),
        screenshots: shots,
      });
      updated.push(name);
    }
    if (!updated.length && before) return [];
    const results = [...entries.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const data = {
      latest: true,
      note: 'The newest pass or fail of each scenario, kept by pixelriver scenario run. Cite scenario:<name> (the newest pass) or scenario:<name>/<shot> in the wiki; a file here is replaced by the next run of its scenario.',
      updated: isoDateTime(now),
      results,
    };
    if (isLink(path.join(dir, 'report.json'))) return null;
    writeFileSync(path.join(dir, 'report.json'), `${JSON.stringify(data, null, 2)}\n`);
    return updated;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// When the shipped art went in: a capture made before it shows placeholder art.

/**
 * The earliest time a shipped file (under public/ or src/assets/, still there) was made by a generator or download
 * that PixelRiver recorded: provenance `createdAt`, leaving out `pixelriver provenance add` records (made in code or by hand,
 * often recorded late). Null when there is none.
 * @param records readAllAssetMeta's answer
 */
export function artInTime(projectRoot: string, records: Array<Record<string, any>>) {
  let first = null;
  for (const rec of records ?? []) {
    const asset = typeof rec?.asset === 'string' ? rec.asset.replace(/\\/g, '/') : '';
    if (!/^(?:public|src\/assets)\//i.test(asset) || asset.split('/').includes('..')) continue;
    if (rec?.request?.summary && typeof rec.request.summary === 'object' && typeof rec.request.summary.how === 'string') continue;
    const at = Date.parse(rec?.createdAt ?? '');
    if (!Number.isFinite(at) || !existsSync(path.join(projectRoot, ...asset.split('/')))) continue;
    if (first === null || at < first) first = at;
  }
  return first;
}

/** A task about how the game looks: its own words, or a Game Target it cites from a look category. */
const LOOK_TASK_RE = /\b(?:looks?|art|visuals?|graphics|palette|lighting|colou?rs?|art style|scenery|backgrounds?|(?:target|locked) (?:frames?|pictures?|images?|leads?)|match(?:es|ing)? the (?:target|lead|picture))\b|\bGT-(?:style|art|palette|light|comp|env|terrain|arch|veg|props|mat|sky|vfx|mood)[a-z]*(?:-[a-z0-9]+)*-\d{2,3}\b/i;
/** One number `pixelriver compare` prints: "brightness -0.02", "palette distance 0.086", "density +88%". */
const COMPARE_NUMBER_RE = /\b(?:brightness|contrast|saturation|palette(?: distance)?|density|dither|speckle)\s*(?:gap|distance)?\s*[:=]?\s*[-+−]?\d+(?:\.\d+)?\s*%?/gi;
/** A picture `pixelriver compare` made, by its reference or its usual names. */
const COMPARE_SHEET_RE = /\S*(?:\bcompare\b|[-_]vs[-_])\S*/gi;
/** Words of the numbers themselves and of where they came from: they say nothing about what the picture shows. */
const NUMBER_WORDS_RE = /\b(?:capture|target|lead|against|versus|vs|and|the|of|at|with|within|limits?|gaps?|axis|axes|sheet|compared?|comparison|matches|match|close|same|pixelriver|play|title)\b/gi;

/**
 * Is a look task's evidence nothing but `pixelriver compare`'s numbers (its sheet or not)? They measure colour averages: a
 * bare room and a rich one can share them, so they never show that a look matches. A picture of the game that is no
 * compare sheet, a scorer's or an owner's verdict, or words for what was seen are evidence.
 * @param evidence the evidence as written: the references and values, with the note
 */
export function onlyCompareNumbers(claim: string, evidence: string): boolean {
  if (!LOOK_TASK_RE.test(claim)) return false;
  const said = evidence.replace(STAMP_RE, ' ').replace(/^\s*evidence\s*:/i, ' ');
  if (said.search(COMPARE_NUMBER_RE) < 0 && said.search(COMPARE_SHEET_RE) < 0) return false;
  const rest = said.replace(COMPARE_SHEET_RE, ' ').replace(COMPARE_NUMBER_RE, ' ');
  if (refsIn(rest).length || /\.(?:png|jpe?g|webp|gif)\b|\.pixelriver\/(?:targets|critic)\//i.test(rest)) return false;
  return (rest.replace(NUMBER_WORDS_RE, ' ').match(/\p{L}{3,}/gu) ?? []).length < 4;
}

/** What to do instead of ticking a look task on compare's numbers, for the tick's refusal and the lint warning. */
export const COMPARE_ONLY_FIX = 'pixelriver compare\'s numbers measure colour, not quality. Open the capture and the target at full size, name the most visible things the target has and the game lacks and fix those; then cite a capture with what it shows (--evidence capture:<name> --note "<what you see>") or a fresh scorer\'s check (pixelriver targets packet, then pixelriver targets score)';

/** "2026-10-18 13:24" in local time. */
export function shortTime(ms: number) {
  const d = new Date(ms);
  return `${localDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
