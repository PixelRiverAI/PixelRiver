// The Library's data: everything a game has had made, grouped by asset, each asset with its receipts. Three sources:
// every one-step run's `step-finished` outputs (but an evidence step's: a picture for review is no asset) and every recipe run's `shipped` results (receipts.mts, under
// `.pixelriver/recipes/runs/`, and the committed copies in `pixelriver/receipts/` of runs this machine does not have; a
// recipe run's takes are never assets, they have no path in the game), the moves log (moves.mts:
// what `pixelriver provenance move` and `retire` moved) and every provenance record (readAllAssetMeta, which merges the
// committed records, the drafts' records and `pixelriver image`'s sidecars). An asset known only from a record that
// names no receipt (made before receipts, or recorded by hand) is `no receipt`; one whose record names a run this
// machine does not have (a clone, a cleared `.pixelriver/`) is `receipt not on this machine`, never "no receipt". A file
// is compared with its newest receipt by content hash (hash.mts: CRLF read as LF in a text file), never by size, since a
// checkout may change a text file's line ends and its size with them; only what is compared is read.
//
// A moved asset keeps its history: a receipt belongs to the path its command wrote until the moves log moves that path
// on, so an asset's receipts are those of its path and of every earlier path the log leads back from, each made before
// the move that carried it (a remake at the old path after the move is a new asset there). A retired file is listed
// `retired` at the path it had, with `retiredTo`. The record's own receipt link is the second source, for moves the
// log does not hold. Paths are compared as the file system tells names apart (case folded on Windows and macOS) and
// shown as last written. Outputs written outside the project are listed apart, by base name. A receipt of a run that is
// damaged or was never sealed says so (`problems`), and the run is named among the problems, not hidden.
//
// It reads and writes nothing else: a run, a record or a log that cannot be read is named in `problems`, and the rest
// is listed. It never throws for what it finds on disk.
//
// The Library also follows content, one level: every receipt output's content hash is indexed, and an asset names what
// it was made from (`madeFrom`): each input of its newest receipt whose hash some receipt made (`input`), and the
// receipt that made the hash its record's `derivedFrom` names (`derived`; `pixelriver provenance derive` records it).
// An asset with no receipt of its own whose source has one (a shipped copy of a draft) is `receipt of its source`.
// Where one hash has several receipts, the newest made before the asset's record (or its own receipt) is taken. A
// record whose run is not on this machine is compared with the hash the record itself pins (`recordMatches`). The
// store's size is counted by `stat` alone (`store`): nothing clears the kept copies yet.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { errorCode, isInt, isRecord } from '../guards.mts';
import { foldCase } from '../paths.mts';
import { pixelriverHome, projectPaths } from '../services/home.mts';
import { stripBom } from '../services/ledger.mts';
import { readAllAssetMeta, symlinkInChain } from '../services/provenance.mts';
import { lateSetAsides } from './choices.mts';
import { makerOf } from './shipping.mts';
import { loadCards } from '../services/cards.mts';
import type { Cards } from '../services/tool-source.mts';
import type { ReceiptLink } from '../services/provenance.mts';
import { FACT_KINDS, factKindOf } from './facts.mts';
import type { FactKind } from './facts.mts';
import { hashFile } from './hash.mts';
import { MOVES_FILE, readMoves } from './moves.mts';
import type { MoveEntry } from './moves.mts';
import { listCommittedOnly, listRuns, readRun, RUN_ID_RE, RUNS_DIR } from './receipts.mts';
import { committedRunDir } from './committed.mts';
import { bodyOf, pinnedRecipe } from './run-header.mts';
import type { OutsideWork } from './outside-work.mts';
import { HAND_STEP, stepType } from './step-types.mts';
import type { RunEvent, RunState, StepState } from './receipts.mts';

export type AssetState = 'in the game' | 'draft' | 'retired' | 'missing';
/** `changed` also for a file that is gone (state `missing`); `not read` for one that is there and could not be read. */
export type AssetMatch = 'receipt' | 'changed' | 'not read' | 'no receipt' | 'receipt not on this machine' | 'receipt of its source';
/** A receipt an asset was made from, one level: an input of its newest receipt, or the source its record names. */
export type MadeFrom = { run: string; path: string | null; via: 'input' | 'derived' };
/** One receipt of an asset: the run, when its output existed, the step type, who ran it, the provider, the output. */
export type LibraryReceipt = {
  id: string; at: string; type: string | null; who: string | null; provider: string | null; capability: string | null;
  /** A recipe run's: the recipe (`sprite`) and what the run makes (its subject), else null. */
  recipe?: string | null; subject?: string | null;
  /** A recipe run's shipped file: the result it is, and the part of it (the result's own file has none). */
  result?: string; part?: string;
  output: string; index?: number;
  /** The output's path as the receipt names it (a moved asset's older receipts name its old path); null outside the project. */
  path: string | null;
  hash: string; sealed: boolean | null;
  /** Work recorded with `pixelriver made` (a `hand` receipt): what it says made the file; absent for any other. */
  work?: OutsideWork;
  /** What is wrong with its run: a damage code of the run's log, or `unsealed`; empty for a sound run. */
  problems: string[];
};
/**
 * What an asset's provenance record says, in short; `byHand` when `pixelriver provenance add` recorded it; `hash` the
 * content hash it pins (null for a record made before receipts); `derivedFrom` the file it was derived from.
 */
export type LibraryRecord = {
  provider: string | null; capability: string | null; model: string | null; commercial: boolean | string | null; createdAt: string | null; legacy: boolean; byHand: boolean;
  hash: string | null; derivedFrom: { asset: string; processing: string; hash: string | null } | null;
};
export type LibraryAsset = {
  path: string; kind: FactKind; state: AssetState; matches: AssetMatch;
  /** How many receipts it has on this machine. */
  made: number;
  /** Newest first. */
  receipts: LibraryReceipt[];
  record: LibraryRecord | null;
  /** The content hash of the file as it is now (the retired copy for a retired asset); null when it was not compared. */
  hash: string | null;
  /** Earlier paths its receipts were made at (moves recorded by `pixelriver provenance move`), newest first. */
  movedFrom: string[];
  /** Where `pixelriver provenance retire` put the file (`.pixelriver/retired/<time>/<path>`), when it is there. */
  retiredTo: string | null;
  /** The run the record names when it is not on this machine. */
  missingRun: string | null;
  /** The receipts it was made from, one level (an input of its newest receipt, the source its record names). */
  madeFrom: MadeFrom[];
  /** For a record whose run is not on this machine: whether the file has the hash the record pins; else null. */
  recordMatches: boolean | null;
  /** The person set it aside after the run that shipped it was sealed approved (a choice kept beside that run). */
  setAsideAfter: { run: string; why: string | null } | null;
};
/** Outputs written outside the project, by base name. */
export type LibraryOutside = { file: string; kind: FactKind; made: number; receipts: LibraryReceipt[] };
export type LibraryProblem = { code: string; message: string; run?: string; asset?: string; file?: string };
export type LibraryFilters = {
  kind?: FactKind | null; noReceipt?: boolean;
  /** Only the assets at this project path or below it (a folder); no outside file. */
  path?: string | null;
  /** Only the asset at one of these project paths (or moved from one), and the outside file of this base name. */
  only?: { paths: string[]; name?: string | null };
};
export type LibraryData = {
  assets: LibraryAsset[]; outside: LibraryOutside[]; problems: LibraryProblem[];
  /** How many of each there are before the filters. */
  total: { assets: number; outside: number };
  filters: { kind: FactKind | null; noReceipt: boolean; path: string | null };
  /** The receipts store on this machine: its runs, its kept copies and their size in bytes (by stat). */
  store: { runs: number; files: number; bytes: number };
};

/** The problems readRun reports that make a run damaged or unreadable (a cut tail and a lost line feed are not). */
const DAMAGE: ReadonlySet<string> = new Set(['header-damaged', 'header-changed', 'chain-broken', 'after-seal', 'log-damaged', 'log-unreadable']);
const HASH_RE = /^sha256:[0-9a-f]{64}$/;

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const codeText = (err: unknown) => String(errorCode(err) ?? (err instanceof Error ? err.message : err));
const isKind = (v: unknown): v is FactKind => FACT_KINDS.some((k) => k === v);
/** A project-relative path as written: forward slashes, no leading `./`. */
const cleanPath = (p: string) => p.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
/** A path as the Library compares paths: cleaned, case folded where the file system ignores case. */
const keyOf = (p: string) => foldCase(cleanPath(p));
const underScratch = (rel: string) => rel.split('/')[0].toLowerCase() === '.pixelriver';
const underRetired = (rel: string) => underScratch(rel) && rel.split('/')[1]?.toLowerCase() === 'retired';

/** The step type of a step attempt: its own event's, else the run header's (one rule for every reader). */
export function stepTypeOf(run: RunState, started: RunEvent | null): string | null {
  return str(started?.stepType) ?? run.header?.step?.type ?? null;
}

/**
 * What is wrong with a run, as codes: the damage readRun found (one cause once: a header that is damaged or missing is
 * not also reported as changed) and, for a one-step run, `unsealed`.
 */
export function runProblems(run: RunState): Array<{ code: string; message: string }> {
  const damaged = run.problems.some((p) => p.code === 'header-damaged');
  const out = run.problems.filter((p) => DAMAGE.has(p.code) && !(damaged && p.code === 'header-changed')).map((p) => ({ code: p.code, message: p.message }));
  if (run.header?.kind === 'step' && run.sealed === false) out.push({ code: 'unsealed', message: 'the command stopped while writing it: it was never sealed' });
  return out;
}

/** A receipt link as a provenance record keeps it (`{ run, step, output, index?, digest }`), or null when it is not one. */
export function receiptLinkOf(v: unknown): ReceiptLink | null {
  if (!isRecord(v)) return null;
  const { run, step, output, index, digest } = v;
  if (typeof run !== 'string' || !RUN_ID_RE.test(run) || typeof step !== 'string' || typeof output !== 'string' || typeof digest !== 'string') return null;
  if (index !== undefined && !(isInt(index) && index >= 1)) return null;
  return { run, step, output, ...(index !== undefined ? { index } : {}), digest };
}

/** A record's receipt link: absent (`receipt` missing or null), the link, or damaged (present and not a link). */
export function recordLink(rec: Record<string, unknown>): { link: ReceiptLink | null; damaged: boolean } {
  if (rec.receipt === undefined || rec.receipt === null) return { link: null, damaged: false };
  const link = receiptLinkOf(rec.receipt);
  return { link, damaged: link === null };
}

/**
 * An output a run's log names, with what the Library keeps of its run and where the moves log has taken it, and the
 * hashes of the inputs of its step.
 */
type Found = LibraryReceipt & { step: string; file: string | null; kind: FactKind | null; now: string | null; inputs: string[] };

/**
 * A recipe run's shipped results, as receipts: each `shipped` line is the asset at its path, made by the step whose
 * take has the hash it shipped (its step type, who ran it, its provider and inputs). A recipe run's takes are never
 * assets: they have no path in the game.
 */
function shippedOf(root: string, run: RunState, problems: string[], cards: () => Cards): Found[] {
  const out: Found[] = [];
  for (const ev of run.events) {
    if (ev.type !== 'shipped' || typeof ev.result !== 'string' || typeof ev.path !== 'string' || typeof ev.hash !== 'string') continue;
    const hash = ev.hash;
    // the take that shipped, as the run's state names it (the approved take, or the part's): its step and output, never
    // its bytes alone (two takes of one run may hold the same bytes)
    const r = run.computed?.results.find((x) => x.name === ev.result);
    const ref = typeof ev.part === 'string' ? (r?.parts.find((x) => x.name === ev.part)?.take ?? null) : (r?.approved?.take ?? r?.take ?? null);
    const sameOut = (o: unknown) => isRecord(o) && ref !== null && o.name === ref.output && (isInt(o.index) ? o.index : null) === (ref.index ?? null) && o.hash === hash;
    let made: { step: string; attempt: StepState['attempts'][number]; facts: Record<string, unknown> | null; output: string | null; index: number | null } | null = null;
    const attempt = ref && ref.run === undefined ? run.steps.find((x) => x.id === ref.step)?.attempts.find((a) => a.attempt === ref.attempt) : undefined;
    const outs = attempt?.finished?.outputs;
    const hit = Array.isArray(outs) ? outs.find(sameOut) : undefined;
    if (attempt && ref && isRecord(hit)) made = { step: ref.step, attempt, facts: isRecord(hit.facts) ? hit.facts : null, output: str(hit.name), index: isInt(hit.index) ? hit.index : null };
    // a fork's result can be a take it reused: its step-reused line holds the output, and the provider it carries
    const reused = made || !ref ? null : reusedOutput(run, ref.step, sameOut);
    const finished = made?.attempt.finished ?? null;
    // the provider that made the picture, walking back along the takes the result was made from (the step that shipped
    // it, a clean, has none of its own); agent work as shipping records it (agentMaker: its tool, the call that made its
    // bytes, its script, else the agent with nothing more known)
    const walked = made ? makerOf(root, run, made.step, made.attempt.attempt, made.output, { env: process.env, cards }) : null;
    const provider = walked ?? (isRecord(finished?.provider) ? finished.provider : reused?.provider ?? null);
    const read = made?.attempt.started?.inputs;
    const where = cleanPath(ev.path);
    out.push({
      id: run.id, at: ev.at, type: made ? stepTypeOf(run, made.attempt.started) : (reused?.type ?? null), who: str(made?.attempt.started?.who),
      recipe: run.header?.kind === 'recipe' ? run.header.recipe.id : null, subject: run.header?.kind === 'recipe' ? run.header.subject : null,
      result: ev.result, ...(typeof ev.part === 'string' ? { part: ev.part } : {}),
      // named as its provenance record's link names it: the step, the output and the index of the take that shipped
      provider: str(provider?.id), capability: str(provider?.capability), output: made?.output ?? reused?.output ?? ev.result, ...(made?.index ? { index: made.index } : reused?.index ? { index: reused.index } : {}), path: where, hash, sealed: run.sealed, problems,
      step: made?.step ?? reused?.step ?? ev.result, file: null, kind: isKind(made?.facts?.kind) ? made.facts.kind : isKind(reused?.facts?.kind) ? reused.facts.kind : null, now: where,
      inputs: (Array.isArray(read) ? read : []).flatMap((i) => (isRecord(i) && typeof i.hash === 'string' ? [i.hash] : [])),
    });
  }
  return out;
}

/** The output a fork's step-reused line of a step carries (the take that shipped): its step, step type (the pinned recipe's), output, index, facts and the provider carried. */
function reusedOutput(run: RunState, step: string, same: (o: unknown) => boolean): { step: string; type: string | null; output: string | null; index: number | null; facts: Record<string, unknown> | null; provider: Record<string, unknown> | null } | null {
  for (const ev of run.events) {
    if (ev.type !== 'step-reused' || ev.step !== step) continue;
    const hit = (Array.isArray(ev.outputs) ? ev.outputs : []).find(same);
    if (!isRecord(hit)) continue;
    const h = run.header;
    const recipe = h?.kind === 'recipe' ? pinnedRecipe(h.recipe) : null;
    const s = recipe?.steps.find((x) => x.id === step);
    const b = s && h?.kind === 'recipe' ? bodyOf(s, h.variants) : null;
    return { step, type: b?.body.type ?? null, output: str(hit.name), index: isInt(hit.index) ? hit.index : null, facts: isRecord(hit.facts) ? hit.facts : null, provider: isRecord(ev.provider) ? ev.provider : null };
  }
  return null;
}

/** Whether a run's step is of a type that makes evidence, not assets: as its pinned contract says, else as the registry does. */
function isEvidence(run: RunState, started: RunEvent | null): boolean {
  const pinned = run.header?.step?.contract;
  if (isRecord(pinned) && typeof pinned.evidence === 'boolean') return pinned.evidence;
  return stepType(stepTypeOf(run, started))?.evidence === true;
}

/** Every output of a run's `step-finished` events, as receipts (a recipe run's: its shipped results); never an evidence step's. */
function outputsOf(root: string, run: RunState, problems: string[], cards: () => Cards): Found[] {
  if (run.header?.kind === 'recipe') return shippedOf(root, run, problems, cards);
  const out: Found[] = [];
  for (const step of run.steps) {
    for (const attempt of step.attempts) {
      const done: RunEvent | null = attempt.finished;
      // what an evidence step makes (a sprite placed on a capture) is a picture for review, never an asset of the game
      if (!done || isEvidence(run, attempt.started)) continue;
      const provider = isRecord(done.provider) ? done.provider : null;
      const at = str(done.finishedAt) ?? done.at;
      const work = outsideWork(stepTypeOf(run, attempt.started), attempt.started?.who, done.details);
      const read = attempt.started?.inputs;
      const inputs = (Array.isArray(read) ? read : []).flatMap((i) => (isRecord(i) && typeof i.hash === 'string' ? [i.hash] : []));
      for (const o of Array.isArray(done.outputs) ? done.outputs : []) {
        if (!isRecord(o) || typeof o.name !== 'string' || typeof o.hash !== 'string') continue;
        const facts = isRecord(o.facts) ? o.facts : null;
        const where = typeof o.path === 'string' ? cleanPath(o.path) : null;
        out.push({
          id: run.id,
          at,
          type: stepTypeOf(run, attempt.started),
          who: str(attempt.started?.who),
          provider: str(provider?.id),
          capability: str(provider?.capability),
          output: o.name,
          ...(isInt(o.index) ? { index: o.index } : {}),
          ...(work ? { work } : {}),
          path: where,
          hash: o.hash,
          sealed: run.sealed,
          problems,
          step: step.id,
          file: typeof o.file === 'string' ? o.file : null,
          kind: isKind(facts?.kind) ? facts.kind : null,
          now: where,
          inputs,
        });
      }
    }
  }
  return out;
}

/** What a `hand` step's finish says of the work (`pixelriver made`); null for any other step. */
export function outsideWork(type: string | null, who: unknown, details: unknown): OutsideWork | null {
  if (type !== HAND_STEP || !isRecord(details)) return null;
  return { tool: str(details.tool), script: str(details.script), by: who === 'person' ? 'person' : 'agent', brought: details.brought === true };
}

/** A receipt as the Library's data shows it (without the fields it uses for grouping). */
const shown = ({ step: _step, file: _file, kind: _kind, now: _now, inputs: _inputs, ...r }: Found): LibraryReceipt => r;
/** Newest first: by the time the output existed, then by run id (ids sort in the order made). */
const newestFirst = (a: Found, b: Found) => (a.at === b.at ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.at < b.at ? 1 : -1);

/** A provenance record's summary for the Library. */
function recordOf(rec: Record<string, unknown>): LibraryRecord {
  const commercial = isRecord(rec.license) ? rec.license.commercial : null;
  const summary = isRecord(rec.request) ? rec.request.summary : null;
  const derived = rec.derivedFrom;
  return {
    provider: str(rec.provider),
    capability: str(rec.capability),
    model: str(rec.model),
    commercial: typeof commercial === 'boolean' || typeof commercial === 'string' ? commercial : null,
    createdAt: str(rec.createdAt),
    legacy: rec.legacy === true,
    byHand: isRecord(summary) && typeof summary.how === 'string',
    hash: str(rec.hash),
    derivedFrom: isRecord(derived) && typeof derived.asset === 'string' ? { asset: derived.asset, processing: String(derived.processing ?? ''), hash: str(derived.hash) } : null,
  };
}

/** A record's time as the latest instant it names (a time without milliseconds is the end of its second), or Infinity. */
function recordTime(rec: Record<string, unknown> | null): number {
  const at = rec ? str(rec.createdAt) : null;
  const ms = at ? Date.parse(at) : NaN;
  if (!at || !Number.isFinite(ms)) return Infinity;
  return /\.\d+Z$/i.test(at) ? ms : ms + 999;
}

/** The kept copies of the runs named (files below each run's steps/, no link followed) and their size, by stat. */
function storeSize(root: string, ids: string[]): LibraryData['store'] {
  const store = { runs: ids.length, files: 0, bytes: 0 };
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // a run without kept copies, or one that cannot be read (its problems say so)
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        try {
          store.bytes += lstatSync(full).size;
          store.files++;
        } catch {
          // gone since it was listed
        }
      }
    }
  };
  for (const id of ids) walk(path.join(root, RUNS_DIR, id, 'steps'));
  return store;
}

/** A JSON object read from a file, or why not (null for a file that is not there). */
function readJsonObject(file: string): { value: Record<string, unknown> } | { problem: string } | null {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    return errorCode(err) === 'ENOENT' ? null : { problem: `could not be read (${codeText(err)})` };
  }
  try {
    const v: unknown = JSON.parse(stripBom(text));
    return isRecord(v) ? { value: v } : { problem: 'is not a JSON object' };
  } catch {
    return { problem: 'is not JSON' };
  }
}

/** Every `*.json` under `dir` (no link is followed), as absolute paths. */
function jsonFilesUnder(dir: string, out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out; // a store that is not there holds no record
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) jsonFilesUnder(full, out);
    else if (e.isFile() && e.name.endsWith('.json')) out.push(full);
  }
  return out;
}

/**
 * The record files readAllAssetMeta skips because they do not read as a JSON object, each as a problem
 * (`record-unreadable`, `file` the record's project path).
 */
export function unreadableRecords(projectRoot: string): LibraryProblem[] {
  const root = path.resolve(projectRoot);
  const { provenanceDir, scratchAssetsMetaDir, imagesMetaDir } = projectPaths(root);
  const problems: LibraryProblem[] = [];
  let committedLink: string | null;
  try {
    committedLink = symlinkInChain(root, ['pixelriver', 'provenance']);
  } catch (err) {
    committedLink = `pixelriver/provenance (${codeText(err)})`;
  }
  if (committedLink) problems.push({ code: 'records-unreadable', file: 'pixelriver/provenance', message: `not read: ${committedLink} is a link or could not be inspected` });
  for (const dir of [...(committedLink ? [] : [provenanceDir]), scratchAssetsMetaDir, imagesMetaDir]) {
    for (const file of jsonFilesUnder(dir)) {
      const read = readJsonObject(file);
      if (read && 'problem' in read) problems.push({ code: 'record-unreadable', file: path.relative(root, file).split(path.sep).join('/'), message: `${read.problem}, so its asset is not listed from it` });
    }
  }
  return problems;
}

/**
 * What is at a project path: a regular file (never through a link; `.pixelriver` itself may be one, as the stores
 * allow), something that is not one (with why), or nothing.
 */
function fileAt(root: string, rel: string): { at: 'file' } | { at: 'other'; why: string } | { at: 'none' } {
  const segs = rel.split('/');
  let link: string | null;
  try {
    link = underScratch(rel) ? symlinkInChain(path.join(root, segs[0]), segs.slice(1)) : symlinkInChain(root, segs);
  } catch (err) {
    return { at: 'other', why: `its folder could not be inspected (${codeText(err)})` };
  }
  if (link) return { at: 'other', why: `it is reached through a link (${underScratch(rel) ? `.pixelriver/${link}` : link}), which the Library does not follow` };
  try {
    return lstatSync(path.join(root, ...segs)).isFile() ? { at: 'file' } : { at: 'other', why: 'it is not a regular file' };
  } catch (err) {
    return errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR' ? { at: 'none' } : { at: 'other', why: `it could not be inspected (${codeText(err)})` };
  }
}

/** The `.pixelriver/retired/<time>` folders, newest first (a link among them is skipped). */
function retiredStamps(root: string): string[] {
  const dir = path.join(root, '.pixelriver', 'retired');
  try {
    if (lstatSync(dir).isSymbolicLink()) return [];
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
  } catch {
    return []; // nothing retired yet
  }
}

/**
 * Apply the moves log to the receipts: each move takes the receipts at its `from` made before it to its `to`. A receipt
 * made at the same instant as a move away from its path belongs to the path's new occupant (`model mark` in place
 * retires the original, then writes the marked file and its receipt).
 */
function followMoves(found: Found[], moves: MoveEntry[]) {
  for (const m of moves) {
    const from = keyOf(m.from);
    for (const f of found) if (f.now !== null && keyOf(f.now) === from && f.at < m.at) f.now = cleanPath(m.to);
  }
}

/** The paths the moves log leads back from `key` (newest first), and the retire that led there, if one did. */
function trailBack(key: string, moves: MoveEntry[]): { from: string[]; retire: MoveEntry | null } {
  const from: string[] = [];
  let retire: MoveEntry | null = null;
  let at = '￿';
  let cur = key;
  for (let guard = 0; guard < 100; guard++) {
    const m = moves.filter((x) => keyOf(x.to) === cur && x.at <= at).at(-1);
    if (!m) break;
    if (m.retired && !retire && !from.length) retire = m;
    else from.push(cleanPath(m.from));
    at = m.at;
    cur = keyOf(m.from);
  }
  return { from, retire };
}

/** A JSON string that is a path in one of the game's asset folders (services/licenses.mts ASSET_DIRS), as a log line holds it. */
const NAMED_PATH_RE = /"(?:\.\/)*((?:public|src|assets)\/(?:[^"\\]|\\.)*)"/gi;

/**
 * Which of `files` (project paths in the asset folders) the Library may know: every path that a run's log, the moves log,
 * an image sidecar or a provenance record's own place names. A look for the names alone, with no run verified, so a hook
 * can ask about a file just made in a fraction of the time libraryData takes in a game with hundreds of runs; a file not
 * among them is one libraryData does not list either. All of them when a log cannot be read: libraryData says why.
 */
export function maybeListed(projectRoot: string, files: readonly string[]): string[] {
  const root = path.resolve(projectRoot);
  const { provenanceDir, scratchAssetsMetaDir, imagesMetaDir } = projectPaths(root);
  const named = new Set<string>();
  const look = (file: string) => {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return;
      throw err;
    }
    for (const m of text.matchAll(NAMED_PATH_RE)) named.add(foldCase(m[1]));
  };
  try {
    const runs = listRuns(root).map((id) => path.join(root, RUNS_DIR, id));
    const committed = listCommittedOnly(root).flatMap((id) => committedRunDir(root, id) ?? []);
    for (const dir of [...runs, ...committed]) look(path.join(dir, 'events.jsonl'));
    look(path.join(root, MOVES_FILE));
    for (const file of jsonFilesUnder(imagesMetaDir)) look(file);
  } catch {
    return [...files];
  }
  const recorded = (rel: string) => [provenanceDir, scratchAssetsMetaDir].some((dir) => existsSync(`${path.join(dir, ...rel.split('/'))}.json`));
  return files.filter((f) => named.has(foldCase(JSON.stringify(f).slice(1, -1))) || recorded(f));
}

/**
 * The Library of a game: its assets grouped by path, each with its state, whether the file matches its newest receipt,
 * how many receipts made it and those receipts (newest first), and its provenance record in short; the outputs written
 * outside the project, by base name; and the problems found on the way (a damaged or unsealed run, an unreadable
 * record, log or file, a damaged receipt link). `filters` narrow the assets (and the outside files) before anything is
 * hashed: to one kind, to those with no receipt on this machine (of their own or of their source), to a folder, or to
 * one path; `total` counts them before. `records`: what readAllAssetMeta returned, when the caller has read it already.
 */
export function libraryData(projectRoot: string, filters: LibraryFilters = {}, { records: given }: { records?: readonly unknown[] } = {}): LibraryData {
  const root = path.resolve(projectRoot);
  const problems: LibraryProblem[] = [];
  // the runs on this machine, and every output their logs name
  let ids: string[] = [];
  try {
    ids = listRuns(root);
  } catch (err) {
    problems.push({ code: 'runs-unreadable', message: err instanceof Error ? err.message : `the receipts folder could not be read (${codeText(err)})` });
  }
  // a run this machine does not have is read from its committed copy (values only: no kept copies to count)
  const committed = listCommittedOnly(root);
  const here = new Set([...ids, ...committed]);
  const found: Found[] = [];
  // the provider cards, read once when agent work's tool is first looked up
  let cards: Cards | undefined;
  const cardsNow = (): Cards => (cards ??= loadCards({ home: pixelriverHome({ ...process.env }), projectRoot: root }));
  const lateAt = new Map<string, { run: string; why: string | null }>();
  for (const id of [...ids, ...committed]) {
    let run: RunState | null;
    try {
      // the runs as their files are now: library verifies them
      run = readRun(root, id, { fresh: true });
    } catch (err) {
      problems.push({ run: id, code: 'log-unreadable', message: `could not be read (${codeText(err)})` });
      continue;
    }
    if (!run) continue;
    const wrong = runProblems(run);
    for (const p of wrong) problems.push({ run: id, ...p });
    found.push(...outputsOf(root, run, [...new Set(wrong.map((p) => p.code))], cardsNow));
    // a result the person set aside after its approval: shown on the asset that is that run's shipped file of that result
    // (its newest receipt is that run's, of that result), never on a later file at the path, nor on a twin of its bytes
    for (const late of lateSetAsides(root, id)) lateAt.set(`${id}|${late.result}`, { run: id, why: late.why });
  }
  // the moves log
  const log = readMoves(root);
  const movesFile = MOVES_FILE.split(path.sep).join('/');
  if (log.unreadable) problems.push({ code: 'moves-unreadable', file: movesFile, message: `could not be read (${log.unreadable}), so moved assets are listed apart from their old paths` });
  if (log.skipped) problems.push({ code: 'moves-damaged', file: movesFile, message: `${log.skipped} of its lines are not a move and were skipped` });
  followMoves(found, log.moves);
  // every receipt output by its content hash, so an asset can be followed to the receipt that made its source
  const byHash = new Map<string, Found[]>();
  for (const f of found) byHash.set(f.hash, [...(byHash.get(f.hash) ?? []), f]);
  /** The newest receipt that made `hash` at or before `before` (ms), other than the runs in `own`. */
  const madeHash = (hash: string, before: number, own: ReadonlySet<string>): Found | null => {
    const made = (byHash.get(hash) ?? []).filter((f) => !own.has(f.id) && Date.parse(f.at) <= before);
    return made.sort(newestFirst)[0] ?? null;
  };
  // the provenance records
  let records: Array<Record<string, unknown>> = [];
  try {
    const all: readonly unknown[] = given ?? readAllAssetMeta(root);
    records = all.filter((r): r is Record<string, unknown> => isRecord(r) && typeof r.asset === 'string' && r.asset !== '');
  } catch (err) {
    problems.push({ code: 'records-unreadable', file: 'pixelriver/provenance', message: `could not be read (${codeText(err)})` });
  }
  problems.push(...unreadableRecords(root));

  /** `place`: where the asset's file is when neither its record nor its receipts say (a retired file known by its kept record). */
  type Group = { key: string; place: string | null; receipts: Found[]; record: Record<string, unknown> | null; folded: string[] };
  const groups = new Map<string, Group>();
  const groupOf = (key: string) => {
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, place: null, receipts: [], record: null, folded: [] }));
    return g;
  };
  const outside = new Map<string, Found[]>();
  for (const f of found) {
    if (f.now !== null) groupOf(keyOf(f.now)).receipts.push(f);
    else if (f.file !== null) outside.set(f.file, [...(outside.get(f.file) ?? []), f]);
  }
  for (const rec of records) groupOf(keyOf(String(rec.asset))).record = rec;
  // a retired file with no receipt: known by the copy of its record retire keeps beside it
  for (const m of log.moves) {
    const key = keyOf(m.to);
    if (!m.retired || groups.has(key) || log.moves.some((x) => keyOf(x.from) === key && x.at >= m.at)) continue;
    const kept = readJsonObject(path.join(root, ...`${cleanPath(m.to)}.provenance.json`.split('/')));
    if (kept && 'value' in kept) groups.set(key, { key, place: cleanPath(m.to), receipts: [], record: kept.value, folded: [] });
  }

  // the record's link, the second source: a receipt of another path is this asset's (folded in when nothing is left
  // at that path), and a link that names what no run here holds, or that is damaged, is a problem
  for (const g of [...groups.values()]) {
    if (!g.record) continue;
    const asset = String(g.record.asset);
    const { link, damaged } = recordLink(g.record);
    if (damaged) problems.push({ asset, code: 'link-damaged', message: 'its provenance record names a receipt in a form PixelRiver cannot read, so it is not compared with one' });
    if (!link || !here.has(link.run)) continue;
    const named = found.find((f) => f.id === link.run && f.step === link.step && f.output === link.output && (link.index === undefined || f.index === link.index));
    if (!named) {
      problems.push({ asset, run: link.run, code: 'receipt-output-missing', message: `its provenance record names output "${link.output}" of step "${link.step}", which that run's log does not hold` });
      continue;
    }
    if (named.now === null || keyOf(named.now) === g.key) continue;
    const old = groups.get(keyOf(named.now));
    if (old && old !== g && !old.record && fileAt(root, named.now).at === 'none') {
      g.receipts.push(...old.receipts);
      g.folded.push(named.now);
      groups.delete(old.key);
    } else if (old && old !== g && !old.record && g.place === null && fileAt(root, cleanPath(asset)).at === 'none') {
      // nothing is at the record's path and the moves log carried its receipt on (a move or retire that missed the
      // record, as a path typed in another case does on Windows): the record follows its receipt, one asset
      old.record = g.record;
      old.place = cleanPath(named.now);
      old.receipts.push(...g.receipts.filter((f) => !old.receipts.includes(f)));
      old.folded.push(...g.folded);
      groups.delete(g.key);
    } else if (!g.receipts.includes(named)) {
      g.receipts.push(named);
    }
  }

  const kind = filters.kind ?? null;
  const noReceipt = filters.noReceipt === true;
  const onlyKeys = filters.only ? filters.only.paths.map(keyOf) : null;
  const folder = filters.path ? keyOf(filters.path).replace(/\/+$/, '') : null;
  const below = (p: string) => folder === null || folder === '' || keyOf(p) === folder || keyOf(p).startsWith(`${folder}/`);
  const stamps = retiredStamps(root);
  const assets: LibraryAsset[] = [];
  let total = 0;
  for (const g of groups.values()) {
    total++;
    const receipts = [...g.receipts].sort(newestFirst);
    const trail = trailBack(g.key, log.moves);
    const movedFrom = [...new Set([...trail.from, ...g.folded])];
    const newest = receipts[0];
    // the path as last written: the record's, else where the newest receipt's file is now; a retired file shows the
    // path it had in the game
    const where = g.place ?? (g.record ? cleanPath(String(g.record.asset)) : newest?.now ?? g.key);
    const display = trail.retire ? cleanPath(trail.retire.from) : where;
    const assetKind = newest?.kind ?? factKindOf(display);
    if (kind !== null && assetKind !== kind) continue;
    if (noReceipt && receipts.length) continue;
    if (!below(display) && !below(g.key)) continue;
    if (onlyKeys && !onlyKeys.includes(keyOf(display)) && !onlyKeys.includes(g.key) && !movedFrom.some((m) => onlyKeys.includes(keyOf(m)))) continue;
    // where the file is, and its state
    let state: AssetState;
    let retiredTo: string | null = null;
    let file: string | null = where;
    const at = fileAt(root, where);
    if (underRetired(where)) {
      state = 'retired';
      retiredTo = where;
    } else if (underScratch(where)) state = 'draft';
    else if (at.at !== 'none') state = 'in the game';
    else {
      // a retire from before the moves log: a copy at .pixelriver/retired/<time>/<path>
      retiredTo = stamps.map((s) => `.pixelriver/retired/${s}/${where}`).find((rel) => fileAt(root, rel).at === 'file') ?? null;
      state = retiredTo ? 'retired' : 'missing';
      file = retiredTo;
    }
    let record = g.record;
    if (!record && retiredTo) {
      const kept = readJsonObject(path.join(root, ...`${retiredTo}.provenance.json`.split('/')));
      record = kept && 'value' in kept ? kept.value : null;
    }
    // what it was made from, one level: the receipts that made its newest receipt's inputs, and the one that made the
    // source its record names (by the hash the record pinned), each the newest before the receipt or record that used it
    const own = new Set(receipts.map((r) => r.id));
    const madeFrom: MadeFrom[] = [];
    const from = (f: Found | null, via: MadeFrom['via']) => {
      if (f && !madeFrom.some((m) => m.run === f.id && m.path === f.now)) madeFrom.push({ run: f.id, path: f.now, via });
    };
    if (newest) for (const h of newest.inputs) from(madeHash(h, Date.parse(newest.at), own), 'input');
    const derivedHash = record && isRecord(record.derivedFrom) ? str(record.derivedFrom.hash) : null;
    if (derivedHash) from(madeHash(derivedHash, recordTime(record), own), 'derived');
    const sourced = !receipts.length && madeFrom.some((m) => m.via === 'derived');
    const { link } = !receipts.length && g.record ? recordLink(g.record) : { link: null };
    const elsewhere = link !== null && !here.has(link.run);
    if (noReceipt && sourced && !elsewhere) continue;
    // compared only when there is a receipt to compare with, or the hash a record whose run is elsewhere pins
    let matches: AssetMatch;
    let hash: string | null = null;
    let missingRun: string | null = null;
    let recordMatches: boolean | null = null;
    if (receipts.length) {
      const there = file ? fileAt(root, file) : { at: 'none' as const };
      if (there.at === 'none') matches = 'changed';
      else if (there.at === 'other') {
        matches = 'not read';
        problems.push({ asset: display, code: 'not-read', message: `not compared with its receipt: ${there.why}` });
      } else {
        try {
          hash = hashFile(path.join(root, ...String(file).split('/')), String(file)).hash;
          matches = hash === newest.hash ? 'receipt' : 'changed';
        } catch (err) {
          matches = 'not read';
          problems.push({ asset: display, code: 'not-read', message: `not compared with its receipt: it could not be read (${codeText(err)})` });
        }
      }
    } else if (link && elsewhere) {
      matches = 'receipt not on this machine';
      missingRun = link.run;
      const pinned = record ? str(record.hash) : null;
      if (pinned && file && fileAt(root, file).at === 'file') {
        try {
          hash = hashFile(path.join(root, ...file.split('/')), file).hash;
          recordMatches = hash === pinned;
        } catch {
          recordMatches = null; // not read: nothing is claimed
        }
      }
    } else matches = sourced ? 'receipt of its source' : 'no receipt';
    assets.push({
      path: display,
      kind: assetKind,
      state,
      matches,
      made: receipts.length,
      receipts: receipts.map(shown),
      record: record ? recordOf(record) : null,
      hash,
      movedFrom,
      retiredTo,
      missingRun,
      madeFrom,
      recordMatches,
      setAsideAfter: receipts[0]?.result ? (lateAt.get(`${receipts[0].id}|${receipts[0].result}`) ?? null) : null,
    });
  }
  assets.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.state < b.state ? -1 : 1));
  const outsideAll: LibraryOutside[] = [...outside.entries()].map(([file, list]) => {
    const receipts = [...list].sort(newestFirst);
    return { file, kind: receipts[0].kind ?? factKindOf(file), made: receipts.length, receipts: receipts.map(shown) };
  }).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const name = filters.only ? (filters.only.name ?? null) : undefined;
  return {
    assets,
    outside: noReceipt || name === null || folder !== null ? [] : outsideAll.filter((o) => (kind === null || o.kind === kind) && (name === undefined || foldCase(o.file) === foldCase(name))),
    problems,
    total: { assets: total, outside: outsideAll.length },
    filters: { kind, noReceipt, path: filters.path ? cleanPath(filters.path) : null },
    store: storeSize(root, ids),
  };
}

/** A log fingerprint as a line shows it: its first 12 hex digits. */
export const shortHash = (h: string | null) => (h && HASH_RE.test(h) ? `${h.slice(7, 19)}…` : String(h));
