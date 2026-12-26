// What the game ships and how each file was made, from its receipts: the data of `pixelriver audit receipts`, which
// `audit ready`, `wiki sync` and the bake-off also read. "Shipped" is the Library's "in the game" (library.mts: any path
// but `.pixelriver/`) without `pixelriver/`, which holds records, never game files; a file outside the folders `services
// licenses` scans is listed with `licenseScan: false`, never dropped. Every such file with a provenance record or a
// receipt is a row; the asset files with neither, and no run that shipped them, are listed apart (`unrecorded`:
// unrecordedFiles, which the hooks also ask about the files just made), and those a run that is open holds (`waiting`).
//
// A row stands against a recipe run when the file is that run's result or was made from it: the run a hand record says
// it took the place of (`replaced: { receipt, hash }`: that run's line of that hash, else, the run being one here or
// committed, its line at this path or its newest, so a record whose hash was pinned again is no way out of it), else the
// run the record's receipt link names when the file has the bytes that run shipped (a revert of a re-make, a merge that
// kept the older of two re-makes), else the
// run whose `shipped` line is the newest receipt at its path, else, when its newest receipt is a one-step command's, the
// run whose result a chain of such receipts leads back to, else (no receipt at its path) the run whose result its
// record's `derivedFrom` names by hash. Its `match` is then:
//   result        the file has the bytes the run shipped
//   derived       it does not, and a chain of recorded steps joins the two: each a sealed one-step receipt whose input
//                 hash is the hash of the link before (`chain`, oldest first). A derive link or a hand record alone is
//                 no recorded step, so a file joined by nothing else is `changed`; but a file joined to the result by
//                 its record's derive link alone, at a path no run shipped to, is work made from it outside any run (`outside a run`)
//   changed       neither: the file was edited after the run shipped it, with no recorded step between
//   receipt damaged   the run's log or header does not verify (runProblems): it vouches for nothing, so no approval. A
//                 run whose header does not read at all is this too for a file a recipe run's record names it for,
//                 or whose newest receipt it is with shipped lines in its log: never hand work
//   run open      the run is not sealed
//   record owed   the run is sealed approved, the file is the one it shipped at the path it shipped to, and no record
//                 names the run's receipt yet
//   not on this machine   the run is neither here nor committed (`pixelriver/receipts/`); `changed` instead when the file
//                 is not the one its record pins (that needs no receipt)
// A row against no recipe run is `outside a run` (a one-step command's receipt, with whether the file is still what it made,
// or a record a person or agent wrote: `provenance add` or `provenance derive`), `no receipt` (a record of a provider's
// file with no receipt: made before receipts), or `not on this machine` (its record names a receipt that is neither here
// nor committed). The approval is the run's verdict on that result, with whether the approved thing is this file or an
// earlier link; `setAsideAfter` is the person's later word setting that result aside (choices.mts lateSetAsides), after
// which the approval no longer stands. Each step that made
// the result (walking back along what each step read) and each link of the chain gives its provider, capability and
// licence: the receipt's where it has one, else the card's for that capability and plan (services/licenses.mts
// licenseOf), `not known` when neither says; a step that called no provider has none.
//
// Read-only and pure over the game folder: it prints nothing and never exits. A run this machine does not have is read
// from its committed copy (readRun), so it answers on a clone. It reads the records once, a file only when there is
// something to compare it with (a run's result, what its one-step receipt made, the hash its record pins when its run
// is not here), and the provider cards only when a licence that must come from one is read: a game
// with no receipts (no run here and none committed) reads no run, hashes no file and loads no card.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isInt, isRecord } from '../guards.mts';
import { recordWritable } from '../machine-record.mts';
import { argWord } from '../output.mts';
import { foldCase } from '../paths.mts';
import { loadCards } from '../services/cards.mts';
import type { findCapability } from '../services/cards.mts';
import { readCredentials } from '../services/credentials.mts';
import { pixelriverHome, projectPaths } from '../services/home.mts';
import { ASSET_DIRS, isAssetMedia, isBrandCopy, isPackageAsset, isShippedAsset, licenseOf, licenseReport, shippedMedia } from '../services/licenses.mts';
import { readAllAssetMeta, readAssetMeta, symlinkInChain } from '../services/provenance.mts';
import { lateSetAsides } from './choices.mts';
import type { FactKind } from './facts.mts';
import { hashFile } from './hash.mts';
import { libraryData, maybeListed, runProblems, stepTypeOf } from './library.mts';
import type { LibraryAsset, LibraryData, LibraryProblem } from './library.mts';
import type { OutsideWork } from './outside-work.mts';
import { handInWords } from './hand-in-words.mts';
import { staleGroups } from './stale-records.mts';
import type { StaleGroup } from './stale-records.mts';
import { listCommittedOnly, listRuns, readRun, RUN_ID_RE } from './receipts.mts';
import type { RunState } from './receipts.mts';
import type { RunEvent, TakeRef } from './run-events.mts';
import { skipAsker } from './run-header.mts';
import { agentMaker, answerOnly, CODE_DRAWN, heldByRuns, makerEntry, stepsBefore } from './shipping.mts';

type Env = Readonly<Record<string, string | undefined>>;
type Cards = Parameters<typeof findCapability>[0];

export const SHIPPED_MATCHES = Object.freeze(['result', 'derived', 'changed', 'receipt damaged', 'run open', 'record owed', 'no receipt', 'outside a run', 'not on this machine'] as const);
export type ShippedMatch = (typeof SHIPPED_MATCHES)[number];
/** A licence as a receipt (or a record) or a card gives it; `from` says which. */
export type ShippedLicense = {
  from: 'receipt' | 'card'; commercial: boolean | 'conditional'; summary: string | null; obligations: string[];
  source: string | null; checked: string | null; plan: string | null; planKnown: boolean;
};
/**
 * One step that made the file: the run and its step (`step` for a one-step receipt), its type, and the provider it
 * called with its capability and model. `license` is null for a step that called no provider (PixelRiver's own work).
 */
export type ShippedStep = { run: string; step: string; type: string | null; provider: string | null; capability: string | null; model: string | null; license: ShippedLicense | 'not known' | null };
/** A recorded step of a chain: the one-step receipt, its type, the path it wrote, the hash it read and the hash it made. */
export type ShippedLink = { run: string; type: string | null; path: string | null; from: string; to: string };
/** The recipe of the run a row stands against, as its header pins it (id and revision from the record when the run is not here). */
/**
 * The recipe a file was made by: its id, revision, source, preset and aspect, and the steps its run was asked to skip
 * (--skip; none: left out) with who asked (`skippedBy`: the person or the agent on its own).
 */
export type ShippedRecipe = { id: string; revision: number; source: string | null; preset: string | null; aspect: string | null; skipped?: string[]; skippedBy?: 'person' | 'agent' };
/**
 * Who approved the run's result (`person`, `stand-in` or `agent`), under which rule, how, when, and whether the
 * approved thing is this file or an earlier link (the result the file was made from, or the file before an edit).
 */
export type ShippedApproval = { by: string; rule: string | null; via: string; at: string; approves: 'this file' | 'an earlier link' };
/** The person's word setting the approved result aside after its approval: when, how it came, and why. */
export type ShippedSetAside = { by: 'person'; at: string; via: string; why: string | null };
/**
 * The file's provenance record in short; `byHand`: written by `provenance add` (its words say how; a `provenance derive`
 * record is not); `replaced`: the receipt and the hash of the shipped result a hand record took the place of.
 */
export type ShippedRecord = { provider: string | null; capability: string | null; byHand: boolean; replaced: { receipt: string; hash: string } | null; license: ShippedLicense | 'not known' };
export type ShippedRow = {
  path: string; kind: FactKind;
  /** Made with a provider's call: a step's or the record's provider is neither the agent nor a brought file. */
  generated: boolean;
  /** Under a folder `services licenses` scans (public/, dist/, src/assets/, node_modules/). */
  licenseScan: boolean;
  /**
   * The file's content hash now; null when there was nothing to compare it with (no receipt, no run's result it took
   * the place of or was made from, no pinned hash of a record whose run is not here), so it was not read.
   */
  hash: string | null;
  match: ShippedMatch;
  /** The recipe run the row stands against; for hand work, its one-step receipt's run (null for a record alone); for a receipt not here, the run named. */
  run: string | null;
  recipe: ShippedRecipe | null;
  /** What the run shipped: its result (and part), where and with which hash. */
  shipped: { result: string; part: string | null; path: string; hash: string } | null;
  /** The recorded steps from what the run shipped to this file (`derived`), oldest first. */
  chain: ShippedLink[];
  approval: ShippedApproval | null;
  /** The person set the approved result aside after its approval: the approval no longer stands (null: they did not). */
  setAsideAfter: ShippedSetAside | null;
  /** The steps that made the run's result, first first, then each link of the chain; a hand receipt's own step. */
  steps: ShippedStep[];
  /** Work outside a run whose newest receipt is a one-step command's: the file is no longer what that receipt made. */
  editedSinceReceipt: boolean;
  /** What a `pixelriver made` receipt says made it; null for any other row. */
  work: OutsideWork | null;
  record: ShippedRecord | null;
};
export type ShippedData = {
  rows: ShippedRow[];
  /** How many rows, generated, approved by a stand-in, and of each match. */
  counts: { files: number; generated: number; standIn: number; match: Record<ShippedMatch, number> };
  /** The Library's problems (a damaged run, an unreadable record) and the files that could not be read. */
  problems: LibraryProblem[];
  /** The asset files in the game that no run, receipt or record names (unrecordedFiles). */
  unrecorded: string[];
  /** The files with no record, or one they changed since, that are handed in already: an open run holds each, and the answer to its result records it (shipping.mts heldByRuns). They are in neither `unrecorded` nor `stale`. */
  waiting: Array<{ path: string; run: string }>;
  /** The files made again since their record, by the receipt they were recorded with (stale-records.mts). */
  stale: StaleGroup[];
  /**
   * Those of them that are a recorded file moved: each has the content of a recorded file that is gone (`from`), so
   * `pixelriver provenance move` carries its record (looked for only while some recorded file is gone).
   */
  moved: Array<{ from: string; to: string }>;
};

/** The most links a chain or a walk back along a run's steps follows. */
const MAX_DEPTH = 32;
const HASH_RE = /^sha256:[0-9a-f]{64}$/;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const keyOf = (p: string) => foldCase(p.replace(/\\/g, '/'));
/**
 * Provider ids that are no provider's call: the agent's own work, the person's (`pixelriver made --by person`), a file
 * brought in, a record that does not say.
 */
const NOT_GENERATED: ReadonlySet<string> = new Set(['agent', 'person', 'brought', 'unknown']);

/** A recipe run's `shipped` line. */
type Line = { run: string; result: string; part: string | null; path: string; hash: string; at: string };
/** An output of a sound sealed one-step receipt: what its step read (hashes), where it wrote, what it called. */
type Made = { run: string; type: string | null; path: string | null; hash: string; inputs: string[]; provider: Record<string, unknown> | null; agent: boolean; kind: string | null };

/**
 * Every shipped file of the game with a record or a receipt, one row each (sorted by path), the counts and the problems
 * found on the way. `records`: what readAllAssetMeta returned, when the caller has read it already. `cards` (the loaded
 * provider cards) are read once, when a licence that must come from a card is first read and none are passed: from the
 * PixelRiver home `env` names, and in a test run that names none, from no home (the seed and the game's cards alone).
 */
export function shippedFiles(projectRoot: string, { env = process.env, cards, records: given }: { env?: Env; cards?: Cards; records?: readonly unknown[] } = {}): ShippedData {
  const root = path.resolve(projectRoot);
  // the records, read once for the Library and the rows (a read that fails is the Library's to read again and name)
  let all: readonly unknown[] | undefined = given;
  if (!all) {
    try {
      all = readAllAssetMeta(root);
    } catch {
      all = undefined;
    }
  }
  const lib = libraryData(root, {}, { records: all });
  const problems = [...lib.problems];
  let loaded: Cards | null = cards ?? null;
  const cardsNow = (): Cards => (loaded ??= loadCards({ home: recordWritable({ env: { ...env } }) ? pixelriverHome({ ...env }) : null, projectRoot: root }));

  // every run here or committed: the recipe runs and their shipped lines, the sound sealed one-step receipts' outputs
  let ids: string[] = [];
  try {
    ids = listRuns(root);
  } catch {
    // the Library names a runs folder that cannot be read among its problems
  }
  const runs = new Map<string, RunState>();
  const lines = new Map<string, Line[]>();
  // the same lines by run, and every path a recipe run shipped to (as the file system compares names)
  const runLines = new Map<string, Line[]>();
  const shippedPaths = new Set<string>();
  const made = new Map<string, Made[]>();
  for (const id of [...ids, ...listCommittedOnly(root)]) {
    let run: RunState | null;
    try {
      run = readRun(root, id);
    } catch {
      continue; // the Library names it (log-unreadable)
    }
    if (!run) continue;
    runs.set(id, run);
    // a run whose header does not read still names, in its log, the paths it shipped (only a recipe run writes shipped
    // lines): they are listed against it, so it answers `receipt damaged` there
    if (run.header?.kind === 'recipe' || headerUnread(run)) {
      for (const ev of run.events) {
        if (ev.type !== 'shipped' || typeof ev.result !== 'string' || typeof ev.path !== 'string' || typeof ev.hash !== 'string') continue;
        const line: Line = { run: id, result: ev.result, part: typeof ev.part === 'string' ? ev.part : null, path: ev.path, hash: ev.hash, at: ev.at };
        lines.set(ev.hash, [...(lines.get(ev.hash) ?? []), line]);
        runLines.set(id, [...(runLines.get(id) ?? []), line]);
        shippedPaths.add(keyOf(ev.path));
      }
    } else if (run.header?.kind === 'step' && run.sealed === true && !runProblems(run).length) {
      for (const a of run.steps.flatMap((s) => s.attempts)) {
        const fin = a.finished;
        if (!fin || fin.outcome !== 'done') continue;
        const inputs = (Array.isArray(a.started?.inputs) ? a.started.inputs : []).flatMap((i) => (isRecord(i) && typeof i.hash === 'string' ? [i.hash] : []));
        for (const o of Array.isArray(fin.outputs) ? fin.outputs : []) {
          if (!isRecord(o) || typeof o.hash !== 'string') continue;
          const m: Made = { run: id, type: stepTypeOf(run, a.started), path: str(o.path), hash: o.hash, inputs, provider: isRecord(fin.provider) && str(fin.provider.id) ? fin.provider : null, agent: a.started?.kind === 'agent', kind: isRecord(o.facts) ? str(o.facts.kind) : null };
          made.set(o.hash, [...(made.get(o.hash) ?? []), m]);
        }
      }
    }
  }
  // every record, by the path it names (as the file system compares names)
  const records = new Map<string, Record<string, unknown>>();
  for (const r of all ?? []) if (isRecord(r) && typeof r.asset === 'string') records.set(keyOf(r.asset), r);
  const runOf = (id: string): RunState | null => runs.get(id) ?? readRun(root, id);

  /** The shipped line of a hash (of one run when named): a run whose header reads before one whose does not, a sealed run's before an open one's, then the newest. */
  const lineOf = (hash: string, run: string | null = null): Line | null => {
    const all = (lines.get(hash) ?? []).filter((l) => run === null || l.run === run);
    const read = (l: Line) => Number(!headerUnread(runs.get(l.run)));
    const sealed = (l: Line) => Number(runs.get(l.run)?.sealed === true);
    return all.sort((a, b) => read(b) - read(a) || sealed(b) - sealed(a) || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))[0] ?? null;
  };
  /** A recipe run's newest shipped line at the asset's path (or a path it was moved from), else its newest line. */
  const lineAt = (run: string, asset: LibraryAsset): Line | null => {
    const own = (runLines.get(run) ?? []).toSorted((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    const here = [asset.path, ...asset.movedFrom].map(keyOf);
    return own.find((l) => here.includes(keyOf(l.path))) ?? own[0] ?? null;
  };
  /** The person's later words setting a run's shipped results aside, by result (read once a run). */
  const lateOf = new Map<string, Map<string, ShippedSetAside>>();
  const setAsideOf = (run: string, result: string): ShippedSetAside | null => {
    let late = lateOf.get(run);
    if (!late) {
      late = new Map();
      try {
        for (const l of lateSetAsides(root, run)) if (!late.has(l.result)) late.set(l.result, { by: 'person', at: l.at, via: l.via, why: l.why });
      } catch {
        // a run whose choices cannot be read: the Library names it among its problems
      }
      lateOf.set(run, late);
    }
    return late.get(result) ?? null;
  };
  /**
   * The recorded steps that join a hash `isTarget` holds to `start`: walking back from `start` along the sound sealed
   * one-step receipts that made each hash, through what each read; the chain oldest first. Null when none does.
   */
  const joinBack = (start: string, isTarget: (h: string) => boolean): { target: string; chain: ShippedLink[] } | null => {
    const seen = new Set([start]);
    let frontier: Array<{ hash: string; chain: ShippedLink[] }> = [{ hash: start, chain: [] }];
    for (let depth = 0; depth <= MAX_DEPTH && frontier.length; depth++) {
      const next: typeof frontier = [];
      for (const f of frontier) {
        if (isTarget(f.hash)) return { target: f.hash, chain: f.chain };
        for (const m of made.get(f.hash) ?? []) {
          for (const i of m.inputs) {
            if (seen.has(i)) continue;
            seen.add(i);
            next.push({ hash: i, chain: [{ run: m.run, type: m.type, path: m.path, from: i, to: f.hash }, ...f.chain] });
          }
        }
      }
      frontier = next;
    }
    return null;
  };

  /** A licence: the one a receipt's provider entry (or a record) carries, else its card's for its capability and plan. */
  const licenseFrom = (meta: Record<string, unknown>): ShippedLicense | 'not known' => {
    const lic = licenseOf(meta, str(meta.plan), cardsNow);
    const c: unknown = lic.commercial;
    if (lic.from === 'none' || !(c === true || c === false || c === 'conditional')) return 'not known';
    return { from: lic.from === 'card' ? 'card' : 'receipt', commercial: c, summary: lic.summary, obligations: lic.obligations, source: lic.source, checked: lic.checked, plan: lic.licensePlan, planKnown: lic.planKnown };
  };
  const stepOf = (run: string, step: string, type: string | null, provider: Record<string, unknown> | null, agent: boolean, kind: string | null, maker: Record<string, unknown> | null = null): ShippedStep => {
    // a recipe run's agent work is what made it as shipping records it (agentMaker); a one-step receipt's agent work is
    // licensed as code-drawn art
    const p = provider ?? maker ?? (agent ? { id: 'agent', capability: (kind !== null && Object.hasOwn(CODE_DRAWN, kind) ? CODE_DRAWN[kind] : CODE_DRAWN.image) } : null);
    // the licence is looked up when it is first read (a sync and `audit ready` never read it)
    let license: ShippedLicense | 'not known' | undefined;
    return { run, step, type, provider: p ? str(p.id) : null, capability: p ? str(p.capability) : null, model: p ? str(p.model) : null, get license() { return p ? (license ??= licenseFrom(p)) : null; } };
  };
  const madeStep = (m: Made): ShippedStep => stepOf(m.run, 'step', m.type, m.provider, m.agent, m.kind);
  /** The step of each link of a chain. */
  const linkSteps = (chain: ShippedLink[]): ShippedStep[] => chain.flatMap((link) => {
    const m = (made.get(link.to) ?? []).find((x) => x.run === link.run);
    return m ? [madeStep(m)] : [];
  });

  /**
   * The steps that made a recipe run's take, walking back along what each read (reused steps and brought takes too),
   * first step first. A step's input is found among the steps before it in the recipe (a step whose output has the same
   * bytes as its input never finds itself or a later step). An agent step that handed in only an answer (shipping.mts
   * answerOnly: the Front stage's named front) is a step of a take that is not data, never its maker.
   */
  const takeSteps = (run: RunState, take: TakeRef): ShippedStep[] => {
    const out: ShippedStep[] = [];
    const seen = new Set<string>();
    let want: string | null | undefined;
    const visit = (r: RunState, step: string, attempt: number, depth: number): void => {
      const key = `${r.id}|${step}|${attempt}`;
      if (depth > MAX_DEPTH || seen.has(key)) return;
      seen.add(key);
      const a = r.steps.find((s) => s.id === step)?.attempts.find((x) => x.attempt === attempt);
      if (!a) {
        // a step a fork reused: walked on in the run that made it, else the provider its reuse line carries
        const reused = r.events.find((e) => e.type === 'step-reused' && e.step === step);
        const from = isRecord(reused?.from) ? reused.from : null;
        const other = from && typeof from.run === 'string' ? runOf(from.run) : null;
        if (other && from && typeof from.step === 'string' && isInt(from.attempt)) return visit(other, from.step, from.attempt, depth + 1);
        out.push(stepOf(r.id, step, null, isRecord(reused?.provider) && str(reused.provider.id) ? reused.provider : null, false, null));
        return;
      }
      const fin = a.finished;
      const first = (Array.isArray(fin?.outputs) ? fin.outputs : []).find(isRecord);
      // the kind of the file traced: the take's own output's
      if (want === undefined) {
        const own = (Array.isArray(fin?.outputs) ? fin.outputs : []).filter(isRecord).find((o) => o.name === take.output) ?? first;
        want = isRecord(own?.facts) ? str(own.facts.kind) : null;
      }
      const answer = a.started?.kind === 'agent' && want !== 'data' && answerOnly(fin);
      const maker = a.started?.kind === 'agent' && !answer ? agentMaker(root, r, step, attempt, null, { env, cards: cardsNow }) : null;
      out.push(stepOf(r.id, step, stepTypeOf(r, a.started), isRecord(fin?.provider) && str(fin.provider.id) ? fin.provider : null, a.started?.kind === 'agent' && !answer, isRecord(first?.facts) ? str(first.facts.kind) : null, maker ? makerEntry(maker) : null));
      // what it read: a take of another step of this run, a take a fork reused, a take brought from another run, each
      // among the steps before it (every step when the run's recipe does not read)
      const before = stepsBefore(r, step);
      const earlier = (e: RunEvent) => e.step !== step && (before === null || (typeof e.step === 'string' && before.has(e.step)));
      for (const input of Array.isArray(a.started?.inputs) ? a.started.inputs : []) {
        if (!isRecord(input) || typeof input.hash !== 'string') continue;
        const hash = input.hash;
        const holds = (outputs: unknown) => (Array.isArray(outputs) ? outputs : []).some((o) => isRecord(o) && o.hash === hash);
        const by = r.events.findLast((e) => e.type === 'step-finished' && e.outcome === 'done' && earlier(e) && holds(e.outputs));
        if (by && typeof by.step === 'string' && isInt(by.attempt)) {
          visit(r, by.step, by.attempt, depth + 1);
          continue;
        }
        const reused = r.events.find((e) => e.type === 'step-reused' && earlier(e) && holds(e.outputs));
        if (reused && typeof reused.step === 'string') {
          visit(r, reused.step, 0, depth + 1); // no attempt of this run: the reuse branch above
          continue;
        }
        const brought = r.header?.kind === 'recipe' ? Object.values(r.header.brought).find((b) => b.hash === hash) : undefined;
        const other = brought?.from ? runOf(brought.from.run) : null;
        if (other && brought?.from) visit(other, brought.from.step, brought.from.attempt, depth + 1);
      }
    };
    const holder = take.run !== undefined ? runOf(take.run) : run;
    if (holder) visit(holder, take.step, take.attempt, 0);
    return out.reverse();
  };

  /** A provenance record in short, with its licence (looked up when first read). */
  const recordOf = (rec: Record<string, unknown>): ShippedRecord => {
    const summary = isRecord(rec.request) ? rec.request.summary : null;
    const r = rec.replaced;
    const replaced = isRecord(r) && typeof r.receipt === 'string' && RUN_ID_RE.test(r.receipt) && typeof r.hash === 'string' && HASH_RE.test(r.hash) ? { receipt: r.receipt, hash: r.hash } : null;
    let license: ShippedLicense | 'not known' | undefined;
    // written by provenance add (a derive's record carries its source's words, and its derive link)
    return { provider: str(rec.provider), capability: str(rec.capability), byHand: isRecord(summary) && typeof summary.how === 'string' && !isRecord(rec.derivedFrom), replaced, get license() { return (license ??= licenseFrom(rec)); } };
  };

  /**
   * One file's row, or null when its file had to be compared and could not be read (a problem says why). `hashNow`
   * gives its hash, read on the first call.
   */
  const rowOf = (asset: LibraryAsset, hashNow: () => string | null): ShippedRow | null => {
    const rec = records.get(keyOf(asset.path)) ?? null;
    const record = rec ? recordOf(rec) : null;
    const base = { work: null, path: asset.path, kind: asset.kind, licenseScan: isShippedAsset(asset.path) || isPackageAsset(asset.path), record };
    const newest = asset.receipts.at(0);
    // the recipe and revision the record names (for a run whose header is not here to say)
    const recorded = rec && isRecord(rec.recipe) && typeof rec.recipe.id === 'string' && typeof rec.recipe.revision === 'number' ? { id: rec.recipe.id, revision: rec.recipe.revision, source: null, preset: null, aspect: null } : null;
    const linked = rec && isRecord(rec.receipt) && typeof rec.receipt.run === 'string' ? rec.receipt.run : null;
    const none = { setAsideAfter: null, editedSinceReceipt: false };
    // a run whose header does not read vouches for nothing: the run the hand record took the place of, the run the
    // record's link names (a recipe run's: it shipped lines, or the record names a recipe), or the newest receipt's run
    // when it shipped lines here
    const unread = (id: string | null | undefined) => (id ? headerUnread(runs.get(id)) : false);
    const damaged = record?.replaced && unread(record.replaced.receipt) ? record.replaced.receipt
      : linked !== null && unread(linked) && (runLines.has(linked) || recorded !== null) ? linked
      : newest && unread(newest.id) && runLines.has(newest.id) ? newest.id : null;
    if (damaged !== null) {
      const hash = hashNow();
      if (hash === null) return null;
      const l = lineAt(damaged, asset);
      return { ...base, hash, generated: generatedOf([], record), match: 'receipt damaged', run: damaged, recipe: recorded, shipped: l ? { result: l.result, part: l.part, path: l.path, hash: l.hash } : null, chain: [], approval: null, steps: [], ...none };
    }
    // the recipe run it stands against (the line it shipped), or the run named that is neither here nor committed
    let against: Line | null = null;
    let missing: string | null = null;
    let joined: { target: string; chain: ShippedLink[] } | null = null;
    // reached through the record's derive link alone
    let byDerive = false;
    // the run the record's link names, when the file is still what that run shipped: a revert of a re-make, or a merge
    // that kept the older of two re-makes, stands against the run it kept, whatever newer receipt is at the path
    let kept: Line | null = null;
    if (!record?.replaced && linked !== null && linked !== newest?.id && runLines.has(linked)) {
      const now = hashNow();
      if (now === null) return null;
      kept = lineOf(now, linked);
    }
    if (record?.replaced) {
      const named = record.replaced.receipt;
      // the run it names, whatever hash it carries: a hash that run never shipped (a record whose hash was pinned again)
      // stands against its line at this path, never falls to hand work
      against = lineOf(record.replaced.hash, named) ?? lineAt(named, asset);
      if (!against && !runs.has(named)) missing = named;
    } else if (kept) against = kept;
    else if (newest?.result !== undefined) against = lineOf(newest.hash, newest.id);
    else if (newest) {
      // made by one-step commands: from a recipe run's result when a chain of their receipts leads back to one (from
      // the file as it is, else from what the newest of them made, when the file changed since)
      const now = hashNow();
      if (now === null) return null;
      joined = joinBack(now, (h) => lines.has(h)) ?? joinBack(newest.hash, (h) => lines.has(h));
      if (joined) against = lineOf(joined.target);
    } else {
      // no receipt at its path: the first of its record's derive links whose source hash a recipe run shipped
      for (let d: unknown = rec?.derivedFrom, i = 0; isRecord(d) && i < MAX_DEPTH && !against; d = d.derivedFrom, i++) {
        if (typeof d.hash === 'string') against = lineOf(d.hash);
      }
      byDerive = against !== null;
      if (!against && asset.matches === 'receipt not on this machine') missing = asset.missingRun;
    }
    if (missing !== null) {
      // no receipt to compare with, but the record pins the file it was written for: one that is not that file changed
      const pinned = rec && typeof rec.hash === 'string' && HASH_RE.test(rec.hash) ? rec.hash : null;
      const now = pinned !== null ? hashNow() : asset.hash;
      if (pinned !== null && now === null) return null;
      return { ...base, hash: now, generated: generatedOf([], record), match: pinned !== null && now !== pinned ? 'changed' : 'not on this machine', run: missing, recipe: recorded, shipped: null, chain: [], approval: null, steps: [], ...none };
    }
    if (!against) {
      // hand work: a one-step command's receipt (whether the file is still what it made), or a record a person or agent
      // wrote; else a record with no receipt
      const own = newest ? (made.get(newest.hash) ?? []).find((m) => m.run === newest.id) : undefined;
      const steps = own ? [madeStep(own)] : newest ? [stepOf(newest.id, 'step', newest.type, newest.provider ? { id: newest.provider, capability: newest.capability } : null, false, null)] : [];
      const hand = newest !== undefined || record?.byHand === true || isRecord(rec?.derivedFrom);
      const now = newest ? hashNow() : asset.hash;
      if (newest && now === null) return null;
      return { ...base, hash: now, generated: generatedOf(steps, record), match: hand ? 'outside a run' : 'no receipt', run: newest?.id ?? null, recipe: null, shipped: null, chain: [], approval: null, steps, setAsideAfter: null, work: newest?.work ?? null, editedSinceReceipt: newest !== undefined && newest.result === undefined && now !== newest.hash };
    }
    // a run's result to compare the file with
    const hash = hashNow();
    if (hash === null) return null;
    const line = against;
    const run = runs.get(line.run);
    const header = run?.header?.kind === 'recipe' ? run.header : null;
    const common = {
      run: line.run,
      recipe: header ? { id: header.recipe.id, revision: header.recipe.revision, source: header.recipe.source, preset: header.preset, aspect: header.aspect, ...(header.skip?.length ? { skipped: [...header.skip], skippedBy: skipAsker(header).by } : {}) } : null,
      shipped: { result: line.result, part: line.part, path: line.path, hash: line.hash },
    };
    const result = run?.computed?.results.find((x) => x.name === line.result);
    const take = line.part !== null ? (result?.parts.find((p) => p.name === line.part)?.take ?? null) : (result?.approved?.take ?? result?.take ?? null);
    const runSteps = run && take ? takeSteps(run, take) : [];
    const verdict = result?.approved ?? null;
    const same = hash === line.hash;
    const approval: ShippedApproval | null = verdict ? { by: verdict.by, rule: verdict.rule, via: verdict.via, at: verdict.at, approves: same ? 'this file' : 'an earlier link' } : null;
    // the chain of recorded steps from what the run shipped to the file as it is
    const chain = same ? [] : joined && joined.target === line.hash && joined.chain.at(-1)?.to === hash ? joined.chain : (joinBack(hash, (h) => h === line.hash)?.chain ?? null);
    // a file made from the result by hand and recorded with provenance derive at a path no run shipped to: hand work
    if (byDerive && chain === null && !shippedPaths.has(keyOf(asset.path))) {
      return { ...base, hash, generated: generatedOf([], record), match: 'outside a run', run: null, recipe: null, shipped: null, chain: [], approval: null, steps: [], ...none };
    }
    // a run whose log or header does not verify vouches for nothing: no approval, no steps, a match of its own
    if (run && runProblems(run).length) return { ...base, hash, ...common, generated: generatedOf([], record), match: 'receipt damaged', chain: [], approval: null, steps: [], ...none };
    const steps = [...runSteps, ...linkSteps(chain ?? [])];
    const row = { ...base, hash, ...common, generated: generatedOf(steps, record), chain: chain ?? [], approval, setAsideAfter: verdict ? setAsideOf(line.run, line.result) : null, steps, editedSinceReceipt: false };
    if (run?.sealed !== true) return { ...row, match: 'run open' };
    if (!same) return { ...row, match: chain !== null ? 'derived' : 'changed' };
    // the file the run shipped, at the path it shipped to, with no record naming the run's receipt: its record is owed
    const atPath = keyOf(line.path) === keyOf(asset.path) || asset.movedFrom.some((m) => keyOf(m) === keyOf(line.path));
    const link = rec && isRecord(rec.receipt) ? rec.receipt : null;
    const owed = atPath && run.state === 'approved' && !(link && link.run === run.id && link.digest === run.digest);
    return { ...row, match: owed ? 'record owed' : 'result' };
  };

  const rows: ShippedRow[] = [];
  for (const asset of lib.assets) {
    if (asset.state !== 'in the game' || asset.path.split('/')[0].toLowerCase() === 'pixelriver' || !listable(root, asset, problems)) continue;
    let read: string | null | undefined = asset.hash ?? undefined;
    const row = rowOf(asset, () => (read === undefined ? (read = readHash(root, asset, problems)) : read));
    if (!row) continue;
    // its fields in the order the type lists them, so --json reads the same way
    const { path: p, kind, generated, licenseScan, hash, match: m, run, recipe, shipped, chain, approval, setAsideAfter, steps, editedSinceReceipt, work, record } = row;
    rows.push({ path: p, kind, generated, licenseScan, hash, match: m, run, recipe, shipped, chain, approval, setAsideAfter, steps, editedSinceReceipt, work, record });
  }
  rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const match: Record<ShippedMatch, number> = { result: 0, derived: 0, changed: 0, 'receipt damaged': 0, 'run open': 0, 'record owed': 0, 'no receipt': 0, 'outside a run': 0, 'not on this machine': 0 };
  for (const r of rows) match[r.match]++;
  const unnamed = unnamedFiles(root, { library: lib });
  const held = heldByRuns(root, [...unnamed, ...rows.filter((r) => r.match === 'changed' || r.editedSinceReceipt).map((r) => r.path)]);
  const unrecorded = unnamed.filter((f) => !held.has(f));
  return { rows, counts: { files: rows.length, generated: rows.filter((r) => r.generated).length, standIn: rows.filter((r) => r.approval?.by === 'stand-in').length, match }, problems, unrecorded, waiting: [...held].map(([at, run]) => ({ path: at, run })), stale: staleGroups(root, lib.assets.filter((a) => !held.has(a.path))), moved: movedFiles(root, unrecorded, lib) };
}

/**
 * The files of `unrecorded` that are a recorded file moved by hand: each has the content hash the record of a file that
 * is gone pins (what `pixelriver provenance move` checks before it moves only the record). Hashes files only while some
 * recorded file is gone.
 */
export function movedFiles(root: string, unrecorded: readonly string[], lib: LibraryData): Array<{ from: string; to: string }> {
  const gone = lib.assets.filter((a) => a.state === 'missing' && a.record !== null && !a.record.legacy && a.record.hash !== null);
  if (!gone.length || !unrecorded.length) return [];
  const byHash = new Map<string, string>();
  for (const a of gone) if (a.record?.hash && !byHash.has(a.record.hash)) byHash.set(a.record.hash, a.path);
  const out: Array<{ from: string; to: string }> = [];
  for (const f of unrecorded) {
    let hash: string;
    try {
      hash = hashFile(path.join(root, ...f.split('/')), f).hash;
    } catch {
      continue; // a file that cannot be read stays a file with no record
    }
    const from = byHash.get(hash);
    if (from !== undefined) out.push({ from, to: f });
  }
  return out;
}

/**
 * The asset files in the game that nothing records: a media file (an image or texture, a sound, a video, a model, a
 * font) under the game's asset folders (services/licenses.mts ASSET_DIRS: public/, src/ and a root assets/, never the
 * build) that no run, no receipt and no provenance record names (the Library's assets, at their paths and the paths they
 * were moved from), other than an unaltered copy of PixelRiver's credit badge or logo, a file an open bake-off holds
 * in the game as a candidate's file or screenshot (bakeoffHeld) and one handed in to a run that is open (shipping.mts
 * heldByRuns). Sorted, project-relative. `paths` looks at those files
 * alone (a hook's new files), `library` is the Library when the caller has read it whole already. Without it a file
 * whose own provenance record names it is recorded, and the Library (every run verified) is read, once, only for the
 * others that a log names (library.mts maybeListed).
 */
export function unrecordedFiles(projectRoot: string, given: { paths?: readonly string[]; library?: LibraryData } = {}): string[] {
  const unnamed = unnamedFiles(projectRoot, given);
  const held = heldByRuns(projectRoot, unnamed);
  return unnamed.filter((f) => !held.has(f));
}

/** unrecordedFiles, with those an open run holds. */
function unnamedFiles(projectRoot: string, { paths, library }: { paths?: readonly string[]; library?: LibraryData }): string[] {
  const root = path.resolve(projectRoot);
  const media = paths ? [...new Set(paths.map((p) => p.replace(/\\/g, '/').replace(/^(\.\/)+/, '')))].filter((p) => isAssetMedia(p, root) && isFileHere(root, p)) : shippedMedia(root, ASSET_DIRS);
  const unsure = library ? media : media.filter((f) => readAssetMeta(root, f) === null);
  if (!unsure.length) return [];
  const maybe = library ? [] : maybeListed(root, unsure);
  const assets = library?.assets ?? (maybe.length ? libraryData(root, { only: { paths: maybe } }).assets : []);
  const known = new Set(assets.flatMap((a) => [a.path, ...a.movedFrom]).map(keyOf));
  const bare = unsure.filter((f) => !known.has(keyOf(f)) && !isBrandCopy(root, f));
  const held = bare.length ? bakeoffHeld(root) : new Set<string>();
  return bare.filter((f) => !held.has(keyOf(f))).sort();
}

/**
 * The project paths the open bake-offs hold in the game (each aspect's current bake-off, not yet decided or dropped):
 * where each candidate's files and screenshots were added from. Read from bakeoff.json as written; one that does not
 * read holds nothing.
 */
function bakeoffHeld(root: string): Set<string> {
  const out = new Set<string>();
  const base = projectPaths(root).bakeoffsDir;
  let aspects: string[] = [];
  try {
    aspects = readdirSync(base);
  } catch {
    return out;
  }
  for (const aspect of aspects) {
    let data: unknown;
    try {
      const stamp = readFileSync(path.join(base, aspect, 'current'), 'utf8').trim();
      if (!/^[\w.-]+$/.test(stamp) || stamp.startsWith('.')) continue;
      data = JSON.parse(readFileSync(path.join(base, aspect, stamp, 'bakeoff.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!isRecord(data) || data.status === 'decided' || data.status === 'dropped' || !Array.isArray(data.candidates)) continue;
    for (const c of data.candidates) {
      if (!isRecord(c)) continue;
      for (const f of [...(Array.isArray(c.files) ? c.files : []), ...(Array.isArray(c.evidence) ? c.evidence : [])]) if (isRecord(f) && typeof f.from === 'string') out.add(keyOf(f.from));
    }
  }
  return out;
}

/**
 * The ways to give files with no record one: a run of the custom recipe, which the owner can follow, pick from and
 * compare; and `pixelriver made` for what no run can hold, or `--brought` for files that were in the game before
 * PixelRiver tracked them.
 */
export const recordWays = (files: readonly string[]) => `${handInWords(files)}. ${noRunWays(files)}`;
/** The ways to give files a record that are no run. */
export const noRunWays = (files: readonly string[]) => `What no run can hold: pixelriver made <file>… --tool <name> --what "<words>"; there before PixelRiver tracked ${files.length === 1 ? 'it' : 'them'}: pixelriver made <file or folder>… --brought`;
/** The command that carries a moved file's record to where it is now. */
export const moveLine = (from: string, to: string) => `pixelriver provenance move ${argWord(from)} ${argWord(to)}`;

/** Whether a project-relative path is a regular file reached through no link. */
function isFileHere(root: string, rel: string): boolean {
  const segs = rel.split('/');
  try {
    return symlinkInChain(root, segs) === null && lstatSync(path.join(root, ...segs)).isFile();
  } catch {
    return false;
  }
}

/** Whether a provider's call made it: a step's provider, else the record's, that is neither the agent nor a brought file. */
function generatedOf(steps: ShippedStep[], record: ShippedRecord | null): boolean {
  const real = (p: string | null) => p !== null && !NOT_GENERATED.has(p);
  return steps.some((s) => real(s.provider)) || real(record?.provider ?? null);
}

/** A run whose header does not read (cut, not JSON, or its files unreadable): readRun gives it no header and names the damage. */
function headerUnread(run: RunState | null | undefined): boolean {
  return run !== null && run !== undefined && run.header === null && runProblems(run).length > 0;
}

/** A file not listed, with why. */
function notListed(problems: LibraryProblem[], asset: LibraryAsset, why: string): false {
  problems.push({ asset: asset.path, code: 'not-read', message: `not listed: ${why}` });
  return false;
}

/**
 * Whether an asset's file is listed: the Library compared it, or it is a regular file not reached through a link (a
 * look at its folders, no read). A file that is not gets a problem; one the Library could not read has its own.
 */
function listable(root: string, asset: LibraryAsset, problems: LibraryProblem[]): boolean {
  if (asset.hash !== null) return true;
  if (asset.matches === 'not read') return false; // the Library's problems say why
  const segs = asset.path.split('/');
  try {
    const link = symlinkInChain(root, segs);
    if (link) return notListed(problems, asset, `it is reached through a link (${link})`);
    return lstatSync(path.join(root, ...segs)).isFile() || notListed(problems, asset, 'it is not a regular file');
  } catch (err) {
    return notListed(problems, asset, `it could not be read (${err instanceof Error ? err.message : String(err)})`);
  }
}

/** The content hash of a listable asset's file now, or null with a problem when it cannot be read: it is then not listed. */
function readHash(root: string, asset: LibraryAsset, problems: LibraryProblem[]): string | null {
  try {
    return hashFile(path.join(root, ...asset.path.split('/')), asset.path).hash;
  } catch (err) {
    notListed(problems, asset, `it could not be read (${err instanceof Error ? err.message : String(err)})`);
    return null;
  }
}

/** How a file that is not cleared leaves the game, its record with it. */
export const TAKE_OUT = 'take it out of the game with its record: pixelriver provenance retire <file>';
/** The first files of notCleared as a line names them, and how many more there are. */
export const unclearedText = (list: ReadonlyArray<{ asset: string; reason: string }>) => `${list.slice(0, 3).map((b) => `${b.asset} (${b.reason})`).join('; ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`;

/**
 * The shipped files not cleared for commercial use, as `pixelriver services licenses` blocks them (licenseReport): the cards
 * and the plans of the PixelRiver home `env` names, none under a test that names no home. Empty for a game that is not
 * commercial. A record whose file is gone still blocks, as in that report: its reason says so and what clears it.
 */
export function notCleared(projectRoot: string, project: Record<string, unknown>, env: Readonly<Record<string, string | undefined>> = process.env): Array<{ asset: string; reason: string }> {
  const home = recordWritable({ env: { ...env } }) ? pixelriverHome({ ...env }) : null;
  let credentials = {};
  try {
    if (home !== null) credentials = readCredentials(home);
  } catch {
    // the plan on a key is only a fallback: without it the most restrictive terms hold, as in services licenses
  }
  const report = licenseReport({ projectRoot, cards: loadCards({ home, projectRoot }), credentials, project });
  const gone = new Set(report.assets.filter((a) => a.exists === false).map((a) => a.asset));
  return report.blockers.map((b) => (gone.has(b.asset) ? { ...b, reason: `${b.reason}; the file is gone: delete pixelriver/provenance/${b.asset}.json if it was taken out on purpose` } : b));
}
