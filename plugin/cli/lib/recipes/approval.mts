// Who approves a recipe run's result. The game's rule is `art.approval` in pixelriver/project.json (validated by
// project.mts approvalRuleProblem), the person's answer to one question:
//   all    every result waits for the person
//   early  "the early art", judged per result: a result waits for the person unless the person's newest word on a
//          result of the same name, in the earlier runs of the same recipe (its files and the preset used, their words
//          left out: sameRecipeHash), the same variants, the same options in force (as values) and the same aspect,
//          approved it and it shipped; then the agent approves, under that run. The agent's own approvals are passed
//          over; a set-aside the person gave, after an approval and the seal too, makes the result theirs again. A
//          run with no aspect, one started part way, or one with a file brought always waits. A text-to-model
//          run can name its first active step without starting part way (partialForApproval).
//   none   the agent approves
//   words  the person's own words, which count only once `confirmed` (the agent said the rule back and the person
//          agreed); where `aspects` covers the run's aspect that answer applies, elsewhere the result waits for the
//          person unless the agent names the part of the words that lets it approve (recorded as the approval's rule)
// `aspects` sets one of the first three per art aspect, in any mode. Unset (or unconfirmed words): the person approves,
// and `recipe run` refuses to start in an attended build until the question is asked.
// In every mode the agent never approves a result whose check failed, nor one made from a take the person set aside, in
// whatever run they said it and wherever the take is used (setAsideAbove). In a hands-off build (granted on this machine:
// grantedProject, as the gates read it) or an unattended run, a result the rule sends to the person is approved by the
// agent as a stand-in, with the reason; `recipe status --stand-ins` lists those. whoApproves is pure; the readers
// around it take the rule, the earlier approvals (this machine's runs and the committed receipts) and the build's state
// from disk.
import { statSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from '../guards.mts';
import { grantedProject } from '../machine-record.mts';
import { approvalRuleProblem } from '../project.mts';
import { readProject } from '../project-root.mts';
import { handsOffReason } from '../verdicts.mts';
import { readAllAssetMeta } from '../services/provenance.mts';
import { listCommittedOnly, listRuns, readRun, RUNS_DIR, verifyRun } from './receipts.mts';
import type { RunEvent } from './run-events.mts';
import { recipeHash } from './run-header.mts';
import type { RecipeRunHeader } from './run-header.mts';
import type { RunView } from './run-state.mts';
import { LATE_WORDS_FILE, lateSetAsides } from './choices.mts';
import { COMMITTED_DIR } from './committed.mts';
import { checkName, runModel } from './takes.mts';
import type { RunModel } from './takes.mts';

export type AspectMode = 'all' | 'early' | 'none';
export type ApprovalMode = AspectMode | 'words';
export type ApprovalRule = { mode: ApprovalMode; words: string | null; confirmed: boolean; aspects: Readonly<Record<string, AspectMode>> };
/**
 * An earlier run's verdict on one of its results, as "the early art" compares it: who gave it, and whether it is an
 * approval that counts (the result shipped the very take approved, no check of it failed); a set-aside counts for nothing.
 */
export type EarlierApproval = { run: string; result: string; by: string; counts: boolean; at: string; recipeHash: string; variants: unknown; options: unknown; aspect: string | null };
/** What decides who approves one result. */
export type ApprovalCase = {
  /** The game's rule (null: unset, or words not confirmed). */
  rule: ApprovalRule | null;
  /** The run and the result it decides for; `entered`: the run started part way or was brought a file. */
  run: { id: string; result: string; entered: boolean; recipeHash: string; variants: unknown; options: unknown; aspect: string | null };
  /** The earlier verdicts, or a function that reads them (called at most once, only where the rule needs them). */
  earlier: readonly EarlierApproval[] | (() => readonly EarlierApproval[]);
  /** The check of the result that failed, or null. */
  checkFailed: string | null;
  /**
   * A result the person set aside that this one is made from (`<result>`, or `<result> of run <id>`), or null;
   * `tooDeep`: what it is made from crosses more runs than are followed. Or a function that reads it (called at most
   * once, only where it decides).
   */
  setAsideAbove?: SetAsideAbove | (() => SetAsideAbove);
  /** Why nobody is there to approve (a hands-off build granted here, an unattended run), or null. */
  handsOff: string | null;
};
/**
 * Who approves: the agent (with the rule its approval records), a stand-in for the person (with the reason nobody is
 * there), or the person (`byRule`, for the person and a stand-in: the agent may still approve as itself by naming the
 * part of the person's words that lets it; `unset`: no rule is set).
 */
export type Approver =
  | { who: 'agent'; why: string; rule: string; basis: ApprovalBasis; byAspect: boolean; under?: string }
  | { who: 'stand-in'; why: string; reason: string; byRule: boolean; basis: ApprovalBasis; byAspect: boolean }
  | { who: 'person'; why: string; byRule: boolean; unset: boolean; basis: ApprovalBasis; byAspect: boolean };
/**
 * What decided who approves, as data: a check that failed, no rule (unset, or words not confirmed), the mode in force
 * (`all`, `none`, `words`), the early art with an earlier approval to follow (`early-match`, `under` that run), with
 * none (`early-none`), or for a run with no aspect (`early-no-aspect`). `byAspect`: the run's aspect's own answer
 * decided, not the rule's mode.
 */
export type ApprovalBasis = 'check-failed' | 'set-aside-above' | 'unset' | 'all' | 'none' | 'words' | 'early-match' | 'early-none' | 'early-no-aspect';
/** A result the person set aside that a result is made from, `tooDeep`, or null (setAsideAbove). */
export type SetAsideAbove = string | { tooDeep: true } | null;
/** A value as it is now: a function's answer, else the value itself. */
const valueNow = <T,>(v: T | (() => T)): T => (typeof v === 'function' ? (v as () => T)() : v);

const ASPECT_MODES: readonly string[] = ['all', 'early', 'none'];

/** `art.approval` as a rule: null when it is not set or holds the person's words not yet confirmed; why it is no rule. */
export function ruleOf(v: unknown): { rule: ApprovalRule | null; problem: string | null } {
  if (v === undefined || v === null) return { rule: null, problem: null };
  const problem = approvalRuleProblem(v);
  if (problem !== null || !isRecord(v)) return { rule: null, problem };
  const mode = v.mode;
  // the validator above holds the mode to its four values: one it let through is its bug, said, never a default
  if (mode !== 'all' && mode !== 'early' && mode !== 'none' && mode !== 'words') return { rule: null, problem: `art.approval.mode ${JSON.stringify(mode)?.slice(0, 40) ?? ''} is none of all, early, none and words` };
  const aspects: Record<string, AspectMode> = {};
  if (isRecord(v.aspects)) for (const [k, m] of Object.entries(v.aspects)) if (m === 'all' || m === 'early' || m === 'none') aspects[k] = m;
  const rule: ApprovalRule = { mode, words: typeof v.words === 'string' ? v.words : null, confirmed: v.confirmed === true, aspects };
  return { rule: mode === 'words' && !rule.confirmed ? null : rule, problem: null };
}

/** JSON with sorted keys: two values with the same content compare equal whatever their key order. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isRecord(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/**
 * The shipped text variants start at model even without --from. Keep the entry on the receipt (Workshop
 * checks it), but do not make the owner review every matching model for naming the first step twice.
 * Check the actual pinned plan without the entry. An earlier live step, even a check, keeps the guard.
 */
function partialForApproval(h: RecipeRunHeader): boolean {
  if (Object.keys(h.brought).length) return true;
  if (h.entry === null) return false;
  if (h.entry !== 'model' || h.recipe.source !== 'shipped' || h.skip?.length || h.stopAt !== null || h.parent !== null) return true;
  if (h.variants.model !== 'meshy-text' && h.variants.model !== 'tripo-text') return true;
  const full = runModel({ ...h, entry: null }, []);
  if (!full || full.problems.length || full.order.find((id) => full.steps.get(id)?.state !== 'skipped') !== 'model') return true;
  const model = full.steps.get('model');
  return model?.state !== 'ready' || model.body?.kind !== 'service' || !model.body.type?.endsWith(':text-to-model');
}

/** The same approval decision inputs for the command, the worker and Studio. */
export function approvalRun(h: RecipeRunHeader, result: string): ApprovalCase['run'] {
  return { id: h.id, result, entered: partialForApproval(h), recipeHash: sameRecipeHash(h.recipe), variants: h.variants, options: h.options, aspect: h.aspect };
}

/** Who approves a result, and why, by the rule (see the module's comment). */
export function whoApproves(c: ApprovalCase): Approver {
  const aspect = c.run.aspect;
  const rule = c.rule;
  const byAspect = rule !== null && aspect !== null && Object.hasOwn(rule.aspects, aspect) && ASPECT_MODES.includes(rule.aspects[aspect]) ? rule.aspects[aspect] : null;
  const person = (why: string, basis: ApprovalBasis, byRule = false, unset = false): Approver => (c.handsOff !== null ? { who: 'stand-in', why, reason: c.handsOff, byRule, basis, byAspect: byAspect !== null } : { who: 'person', why, byRule, unset, basis, byAspect: byAspect !== null });
  // in every mode, a result whose check failed is the person's alone
  if (c.checkFailed !== null) return { who: 'person', why: `${checkName(c.checkFailed)} failed on it, and the agent never approves such a result`, byRule: false, unset: false, basis: 'check-failed', byAspect: false };
  // nor one made from a result of the same run the person set aside
  const above = valueNow(c.setAsideAbove ?? null);
  if (above) return { who: 'person', why: typeof above === 'string' ? `it is made from result ${above}, which the person set aside` : `it is made through more than ${MAX_MADE_FROM_HOPS} runs, past which a set-aside is not followed`, byRule: false, unset: false, basis: 'set-aside-above', byAspect: false };
  if (rule === null) return person('no art approval rule is set (art.approval in pixelriver/project.json, or the person\'s own words not yet confirmed)', 'unset', false, true);
  const mode = byAspect ?? rule.mode;
  const where = byAspect !== null ? ` for aspect ${aspect}` : '';
  switch (mode) {
    case 'all': return person(`the rule${where} is all of it: every result waits for the person`, 'all');
    case 'none': return { who: 'agent', why: `the rule${where} is none of it: the agent approves`, rule: `none of it${where}`, basis: 'none', byAspect: byAspect !== null };
    case 'early': {
      if (aspect === null) return person('the rule is the early art, and a run with no aspect always waits for the person', 'early-no-aspect');
      if (c.run.entered) return person(`the rule${where} is the early art, and a run started part way or with a file brought always waits for the person`, 'early-none');
      // the person's newest word on this result in the earlier runs of the same recipe, preset, options and aspect decides:
      // the agent's own approvals under the rule are passed over
      const newest = valueNow(c.earlier).filter((e) => e.by === 'person' && e.run !== c.run.id && e.result === c.run.result && e.recipeHash === c.run.recipeHash && e.aspect === aspect && canonical(e.variants) === canonical(c.run.variants) && canonical(e.options) === canonical(c.run.options))
        // newest by when the person said it (a later set-aside of an older run's result is newer than a later run's approval)
        .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.run < b.run ? 1 : a.run > b.run ? -1 : 0))[0];
      if (newest?.counts) return { who: 'agent', why: `the rule${where} is the early art, and the person approved result ${c.run.result} of run ${newest.run} of the same recipe, preset, options and aspect`, rule: `the early art: under the person's approval of result ${c.run.result} of run ${newest.run}`, basis: 'early-match', byAspect: byAspect !== null, under: newest.run };
      return person(newest ? `the rule${where} is the early art, and the person's newest word on result ${c.run.result} of a run of the same recipe, preset, options and aspect ${aspect}, said ${newest.at} of run ${newest.run}, is no approval that counts` : `the rule${where} is the early art, and no earlier run of the same recipe, preset, options and aspect ${aspect} had result ${c.run.result} approved by the person`, 'early-none');
    }
    default: return person('the rule is the person\'s own words: the agent approves only by naming the part of them that lets it', 'words', true);
  }
}

/** The words of a text, in order, case folded (punctuation between them left out). */
const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
/** How many words in a row a quote of the person's words holds at least (all of them when they have fewer). */
export const QUOTE_MIN_WORDS = 3;

/**
 * Whether `part` quotes the person's words: whole words of them, in their order, at least QUOTE_MIN_WORDS in a row (the
 * whole rule when it has fewer), compared ignoring case, white space and punctuation.
 */
export function quotesWords(words: string, part: string): boolean {
  const all = wordsOf(words);
  const quoted = wordsOf(part);
  if (!quoted.length || quoted.length < Math.min(QUOTE_MIN_WORDS, all.length)) return false;
  for (let i = 0; i + quoted.length <= all.length; i++) if (quoted.every((w, k) => all[i + k] === w)) return true;
  return false;
}

/** Why a --rule does not count, as data: `project-unreadable`, `rule-unconfirmed` (no confirmed words to quote), `rule-not-quoted`. */
export type RuleMisfit = { code: 'project-unreadable' | 'rule-unconfirmed' | 'rule-not-quoted'; message: string };

/**
 * Why `part` (`recipe approve --by agent --rule`) does not let the agent approve by the person's words, or null: it must
 * quote a part of the game's confirmed words.
 */
export function ruleMisfit(projectRoot: string, env: Readonly<Record<string, string | undefined>>, part: string): RuleMisfit | null {
  const setting = approvalSetting(projectRoot, env);
  if ('unreadable' in setting) return { code: 'project-unreadable', message: `pixelriver/project.json cannot be read (${setting.unreadable})` };
  const words = setting.rule?.mode === 'words' ? setting.rule.words : null;
  if (words === null) return { code: 'rule-unconfirmed', message: 'the game has no confirmed rule in the person\'s own words to quote' };
  return quotesWords(words, part) ? null : { code: 'rule-not-quoted', message: `"${part.slice(0, 80)}" does not quote the person's words ("${words.slice(0, 200)}"): --rule quotes the part that lets you approve, whole words in their order, at least ${QUOTE_MIN_WORDS} in a row (all of them when they are fewer)` };
}

/**
 * The verdicts of each sealed, sound recipe run on its results (soundRuns), on this machine and in the committed
 * receipts: each approval or set-aside, by whom, and whether it is an approval that counts. A run started part way or
 * with a file brought is never an earlier run for the early art.
 */
export function earlierApprovals(projectRoot: string): EarlierApproval[] {
  const sealed = soundRuns(projectRoot, ['approved', 'set-aside']);
  const seen = new Set(sealed.map((x) => x.id));
  const words = sealed.filter(({ header: h }) => !partialForApproval(h)).flatMap(({ id, header: h, results }) => results.flatMap((res) => {
    // the person's set-aside after the approval is their newest word on the result
    const late = lateWords(projectRoot, id).get(res.name);
    if (late !== undefined) return [{ run: id, result: res.name, by: 'person', counts: false, at: late, recipeHash: sameRecipeHash(h.recipe), variants: h.variants, options: h.options, aspect: h.aspect }];
    const verdict = res.approved ?? res.setAside;
    if (!verdict) return [];
    return [{ run: id, result: res.name, by: verdict.by, counts: res.approved !== null && countsAsApproved(res), at: verdict.at, recipeHash: sameRecipeHash(h.recipe), variants: h.variants, options: h.options, aspect: h.aspect }];
  }));
  // a run still open (or any other that is no sound earlier run): the person's set-aside is their word from the moment
  // it is said, in the run (an approval they took back included) or after its result shipped; an approval there counts
  // for nothing until the run is sealed
  let open: string[] = [];
  try {
    open = listRuns(projectRoot).filter((id) => !seen.has(id));
  } catch {
    open = [];
  }
  for (const id of open) {
    const r = readRun(projectRoot, id);
    const h = r?.header;
    if (!r || h?.kind !== 'recipe' || partialForApproval(h)) continue;
    const said = new Map(lateWords(projectRoot, id));
    for (const res of r.computed?.results ?? []) if (res.setAside?.by === 'person' && !said.has(res.name)) said.set(res.name, res.setAside.at);
    for (const [result, at] of said) words.push({ run: id, result, by: 'person', counts: false, at, recipeHash: sameRecipeHash(h.recipe), variants: h.variants, options: h.options, aspect: h.aspect });
  }
  return words;
}

/** The results the person set aside after their approval (a choice beside the run), each with when they said it. */
const lateWords = (projectRoot: string, run: string) => new Map(lateSetAsides(projectRoot, run).map((l) => [l.result, l.at] as const));

/** An approval that counts: the result shipped the very take approved, and no check of it failed. */
const countsAsApproved = (res: RunView['results'][number]) => res.approved !== null && res.shipped !== null && res.take !== null && res.shipped.hash === res.take.hash && !res.failedChecks.length;

/** The results the person set aside after a run was sealed approved (a choice beside the run). */
const lateAsides = (projectRoot: string, run: string) => new Set(lateSetAsides(projectRoot, run).map((l) => l.result));

/** The most runs the walk of what a result is made from crosses (a brought take of a brought take…) before it stops. */
export const MAX_MADE_FROM_HOPS = 32;

/** A take as its holder names it: the run whose attempt made it, the step, attempt, output and index. */
const holderKey = (holder: string, t: { step: string; attempt: number; output: string; index?: number }) => `${holder}|${t.step}|${t.attempt}|${t.output}|${t.index ?? ''}`;

/** Where the person set a take aside: the run and the result. */
export type RefusedAt = { run: string; result: string };
/** The takes the person set aside, by holder and by content hash. */
export type RefusedTakes = { byHolder: ReadonlyMap<string, RefusedAt>; byHash: ReadonlyMap<string, RefusedAt> };
/** One attempt's take as the walk reads it: its holder, and the hashes of the files its attempt read. */
type MadeTake = { holder: string; run: string; inputs: readonly string[] };
/** Every take of the game's runs by content hash, and the takes the person set aside. */
export type GameTakes = { byHash: ReadonlyMap<string, readonly MadeTake[]>; refused: RefusedTakes };

/**
 * Every take the game's runs made (each attempt that finished done, by its output's hash, with the hashes of what that
 * attempt read) and the takes the person set aside: every result the person set aside, in its run, after the seal, or
 * after it shipped while the run is open (the late choices beside a run), by the take it stood for (its holder: the run
 * whose attempt made it, through a reused step) and by its hash.
 */
export function gameTakes(projectRoot: string): GameTakes {
  const root = path.resolve(projectRoot);
  const byHash = new Map<string, MadeTake[]>();
  const byHolder = new Map<string, RefusedAt>();
  const refusedHash = new Map<string, RefusedAt>();
  let local: string[] = [];
  try {
    local = listRuns(root);
  } catch {
    local = [];
  }
  // each run is read again only when its log or its choices changed, and the whole index is made again only when one did
  // (a command asks for each result it shows)
  // the person's later words beside a run's committed values are part of its stamp (they change no file of the run)
  const later = (id: string) => statWord(path.join(root, COMMITTED_DIR, id, LATE_WORDS_FILE));
  const signed = [...local.map((x) => [x, false] as const), ...listCommittedOnly(root).map((x) => [x, true] as const)].map(([id, committed]) => [id, committed ? `committed|${later(id)}` : `${statWord(path.join(root, RUNS_DIR, id, 'events.jsonl'))}|${statWord(path.join(root, RUNS_DIR, id, 'choices'))}|${later(id)}`] as const);
  const gameKey = `${root}\n${signed.map(([id, sign]) => `${id}:${sign}`).join('\n')}`;
  if (gameKept?.key === gameKey) return gameKept.game;
  for (const [id, sign] of signed) {
    const key = `${root}|${id}`;
    let read = runTakesMemo.get(key);
    if (!read || read.sign !== sign) {
      read = { sign, ...runTakes(root, id) };
      runTakesMemo.set(key, read);
    }
    for (const [hash, m] of read.made) byHash.set(hash, [...(byHash.get(hash) ?? []), m]);
    for (const x of read.refused) {
      byHolder.set(x.holder, x.at);
      refusedHash.set(x.hash, x.at);
    }
  }
  const game: GameTakes = { byHash, refused: { byHolder, byHash: refusedHash } };
  gameKept = { key: gameKey, game };
  return game;
}
/** The index gameTakes made last, by the stamps of every run it read. */
let gameKept: { key: string; game: GameTakes } | null = null;

/** What one run adds to gameTakes: its takes by hash, and the takes the person set aside in it. */
type RunTakes = { made: Array<[string, MadeTake]>; refused: Array<{ holder: string; hash: string; at: RefusedAt }> };
/** Each run's RunTakes as last read, with the size and time of its log and choices then. */
const runTakesMemo = new Map<string, RunTakes & { sign: string }>();

/** A file's or folder's size and time, or "-" when it is not there. */
function statWord(file: string): string {
  try {
    const st = statSync(file);
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return '-';
  }
}

/** One run's takes by hash and the person's set-asides in it (gameTakes). */
function runTakes(root: string, id: string): RunTakes {
  const out: RunTakes = { made: [], refused: [] };
  const r = readRun(root, id);
  // a one-step receipt (a command run by hand: sprite scale, sprite clean…) holds its inputs' hashes and its outputs'
  // as a recipe run's step does: what it made is made from what it read
  if (!r || (r.header?.kind !== 'recipe' && r.header?.kind !== 'step')) return out;
  const started = new Map<string, string[]>();
  for (const e of r.events) {
    if (e.type === 'step-started' && typeof e.step === 'string' && typeof e.attempt === 'number') started.set(`${e.step}|${e.attempt}`, (Array.isArray(e.inputs) ? e.inputs : []).flatMap((i) => (isRecord(i) && typeof i.hash === 'string' ? [i.hash] : [])));
    if (e.type !== 'step-finished' || e.outcome !== 'done' || typeof e.step !== 'string' || typeof e.attempt !== 'number' || !Array.isArray(e.outputs)) continue;
    for (const o of e.outputs) {
      if (!isRecord(o) || typeof o.name !== 'string' || typeof o.hash !== 'string') continue;
      const t = { step: e.step, attempt: e.attempt, output: o.name, ...(typeof o.index === 'number' ? { index: o.index } : {}) };
      out.made.push([o.hash, { holder: holderKey(id, t), run: id, inputs: started.get(`${e.step}|${e.attempt}`) ?? [] }]);
    }
  }
  // a late word is said only of a result that shipped
  const late = r.events.some((e) => e.type === 'shipped') ? lateAsides(root, id) : new Set<string>();
  for (const x of r.computed?.results ?? []) {
    if (!x.take || (x.setAside?.by !== 'person' && !late.has(x.name))) continue;
    out.refused.push({ holder: holderKey(x.take.run ?? id, x.take), hash: x.take.hash, at: { run: id, result: x.name } });
  }
  return out;
}

/**
 * The person's set-aside a take is made from, or null: the walk of every take its chain read (through reused steps to
 * their holders, through a brought take to that take and on through the run that made it, a file read by its bytes),
 * each matched by its holder or its hash. Two takes of equal bytes are one picture here: a twin of a take the person set
 * aside is theirs too. A walk that would cross more than MAX_MADE_FROM_HOPS runs stops and sends the result to the person
 * (`tooDeep`).
 */
export function refusedAbove(game: GameTakes, take: { holder: string; hash: string }): RefusedAt | { tooDeep: true } | null {
  const hit = game.refused.byHolder.get(take.holder) ?? game.refused.byHash.get(take.hash);
  if (hit) return hit;
  const seen = new Set<string>([take.hash]);
  let level: Array<{ hash: string; run: string | null; hops: number }> = [{ hash: take.hash, run: null, hops: 0 }];
  while (level.length) {
    const next: typeof level = [];
    for (const { hash, run, hops } of level) {
      for (const m of game.byHash.get(hash) ?? []) {
        const h = run !== null && m.run !== run ? hops + 1 : hops;
        if (h > MAX_MADE_FROM_HOPS) return { tooDeep: true };
        const at = game.refused.byHolder.get(m.holder);
        if (at) return at;
        for (const i of m.inputs) {
          const byBytes = game.refused.byHash.get(i);
          if (byBytes) return byBytes;
          if (seen.has(i)) continue;
          seen.add(i);
          next.push({ hash: i, run: m.run, hops: h });
        }
      }
    }
    level = next;
  }
  return null;
}

/**
 * A result the person set aside that a result is made from, or null: in the same run, a result its step descends from;
 * and (with `projectRoot`) in any run of the game, by the take (refusedAbove): a set-aside follows the take into a fork
 * that reuses it, a parent or sibling run that holds it, a run that brings it or a file of its bytes, and whatever is
 * made from those.
 */
export function setAsideAbove(run: { header: RecipeRunHeader; view: RunView; model: RunModel }, result: string, projectRoot: string | null = null, game: GameTakes | null = null): string | { tooDeep: true } | null {
  const r = run.view.results.find((x) => x.name === result);
  const above = r?.step ? run.model.statics.get(r.step) : undefined;
  if (!r?.step || !above) return null;
  const here = run.view.results.find((x) => x.name !== result && x.setAside?.by === 'person' && x.step !== null && above.has(x.step));
  if (here) return here.name;
  if (projectRoot === null || !r.take) return null;
  const found = refusedAbove(game ?? gameTakes(projectRoot), { holder: holderKey(r.take.run ?? run.header.id, r.take), hash: r.take.hash });
  if (found === null) return null;
  if ('tooDeep' in found) return found;
  return found.run === run.header.id ? found.result : `${found.result} of run ${found.run}`;
}

/** A recipe run that proves its recipe, with its approvals: every result of it approved in a way that counts. */
export type SoundRun = { id: string; header: RecipeRunHeader; approvals: Array<{ result: string; by: string }> };

/**
 * The recipe runs whose approvals count, on this machine and in the committed receipts: a run sealed `approved` that
 * verifies sound (its chain, its takes on this machine; every committed record of this game that names it pins its
 * digest), and a committed copy only when a committed provenance record of this game names it with that digest (a
 * copy brought in from elsewhere counts for nothing). Its approvals that count: each of a result that shipped the very
 * take approved, no check of which failed. A run cancelled, set aside or still open, and an edited log, count for
 * nothing.
 */
export function soundApprovedRuns(projectRoot: string): SoundRun[] {
  // a run proves its recipe only whole: it worked on every result of the recipe (none outside it), it was not started
  // at a step and brought no file, and every result was approved with no failed check, none set aside then or later
  return soundRuns(projectRoot, ['approved']).flatMap(({ id, header, results, outside }) => {
    const whole = !outside.length && header.entry === null && !Object.keys(header.brought).length && results.length > 0 && results.every(countsAsApproved) && !lateAsides(projectRoot, id).size;
    return whole ? [{ id, header, approvals: results.map((res) => ({ result: res.name, by: res.approved?.by ?? '' })) }] : [];
  });
}

/**
 * The recipe runs sealed in one of `states` that verify sound (their chain, their takes on this machine; every committed
 * record of this game that names one pins its digest), a committed copy only when a committed provenance record of this
 * game names it with that digest; with each one's results as computed.
 */
function soundRuns(projectRoot: string, states: readonly string[]): Array<{ id: string; header: RecipeRunHeader; results: RunView['results']; outside: string[] }> {
  let ids: string[] = [];
  try {
    ids = [...listRuns(projectRoot), ...listCommittedOnly(projectRoot)];
  } catch {
    ids = listCommittedOnly(projectRoot);
  }
  let records: Array<Record<string, unknown>> = [];
  try {
    records = readAllAssetMeta(projectRoot).filter((r) => typeof r.asset === 'string' && r.asset.split('/')[0].toLowerCase() !== '.pixelriver' && isRecord(r.receipt));
  } catch {
    records = [];
  }
  const out: Array<{ id: string; header: RecipeRunHeader; results: RunView['results']; outside: string[] }> = [];
  for (const id of ids) {
    const r = readRun(projectRoot, id);
    const h = r?.header;
    if (!r || h?.kind !== 'recipe' || !r.computed || r.state === null || !states.includes(r.state) || r.digest === null) continue;
    const pins = records.flatMap((rec) => (isRecord(rec.receipt) && rec.receipt.run === id ? [rec.receipt.digest] : []));
    if (pins.some((d) => d !== r.digest) || (r.committed && !pins.length)) continue;
    if (!verifyRun(projectRoot, id)?.ok) continue;
    out.push({ id, header: h, results: r.computed.results, outside: r.computed.outside });
  }
  return out;
}

/** The game's rule and why nobody is there to approve, as this machine grants them; `unreadable` when project.json is not. */
export function approvalSetting(projectRoot: string, env: Readonly<Record<string, string | undefined>>): { rule: ApprovalRule | null; problem: string | null; handsOff: string | null } | { unreadable: string } {
  let project: Record<string, unknown> | null;
  try {
    project = grantedProject(projectRoot, readProject(projectRoot), { env: { ...env } });
  } catch (err) {
    return { unreadable: err instanceof Error ? err.message : String(err) };
  }
  const art = project?.art;
  const read = ruleOf(isRecord(art) ? art.approval : undefined);
  return { ...read, handsOff: handsOffReason(project, { ...env }) };
}

/** Who approves the art, in a few words for an agent: the rule as this machine grants it (with each aspect's own mode). */
export function approvalWords(projectRoot: string, env: Readonly<Record<string, string | undefined>>): string {
  const s = approvalSetting(projectRoot, env);
  if ('unreadable' in s) return `not known: pixelriver/project.json does not read (${s.unreadable})`;
  if (s.problem !== null) return `not known: ${s.problem}`;
  const r = s.rule;
  const mode = (m: string) => (m === 'all' ? 'the person approves all of it' : m === 'none' ? 'the agent approves all of it' : 'the person approves the early art (the first result per recipe, preset, variant, options and aspect), the agent the rest');
  const base = r === null ? 'not set yet (or the person\'s own words not yet confirmed): every result waits for the person' : r.mode === 'words' ? `the person's own words: "${r.words ?? ''}"` : mode(r.mode);
  const aspects = r === null ? [] : Object.entries(r.aspects).map(([k, m]) => `for aspect ${k}, ${mode(m)}`);
  return `${base} (art.approval)${aspects.length ? `; ${aspects.join('; ')}` : ''}${s.handsOff !== null ? `; in this build a stand-in answers for the person (${s.handsOff})` : ''}`;
}

/** Who approves a result of a run, as the game stands: the rule, the earlier approvals and the build's state read now. */
export function approverOf(projectRoot: string, run: { header: RecipeRunHeader; view: RunView; model: RunModel }, result: string, env: Readonly<Record<string, string | undefined>>): Approver | { unreadable: string } | { invalid: string } {
  const setting = approvalSetting(projectRoot, env);
  if ('unreadable' in setting) return setting;
  if (setting.problem !== null) return { invalid: setting.problem };
  const r = run.view.results.find((x) => x.name === result);
  const h = run.header;
  return whoApproves({
    rule: setting.rule,
    run: approvalRun(h, result),
    // read only where the rule reads them (whoApproves)
    earlier: () => earlierApprovals(projectRoot),
    checkFailed: r?.failedChecks[0] ?? null,
    setAsideAbove: () => setAsideAbove(run, result, projectRoot),
    handsOff: setting.handsOff,
  });
}

/** A pick or an approval a stand-in made for the person: what their rule would have sent to them. */
export type StandIn = { run: string; recipe: string; kind: 'pick' | 'approval'; step: string | null; result: string | null; why: string | null; at: string; sealed: string | null };

/** The stand-in picks and approvals in the runs named (default: every run on this machine and every committed one). */
export function standInsOf(projectRoot: string, runs?: readonly string[]): StandIn[] {
  let ids: readonly string[] = runs ?? [];
  if (!runs) {
    try {
      ids = [...listRuns(projectRoot), ...listCommittedOnly(projectRoot)];
    } catch {
      ids = listCommittedOnly(projectRoot);
    }
  }
  const out: StandIn[] = [];
  for (const id of ids) {
    const r = readRun(projectRoot, id);
    if (!r || r.header?.kind !== 'recipe') continue;
    const recipe = r.header.recipe.id;
    const sealed = r.computed?.sealed ?? null;
    const text = (e: RunEvent, k: string) => (typeof e[k] === 'string' ? String(e[k]) : null);
    for (const e of r.events) {
      if (e.by !== 'stand-in') continue;
      if (e.type === 'picked') out.push({ run: id, recipe, kind: 'pick', step: text(e, 'step'), result: null, why: text(e, 'why'), at: e.at, sealed });
      if (e.type === 'approved') out.push({ run: id, recipe, kind: 'approval', step: null, result: text(e, 'result'), why: text(e, 'why'), at: e.at, sealed });
    }
  }
  return out;
}

/**
 * A recipe's content as "proven" compares it: the hash of its recipe.json and prompts (presets left out). For a run that
 * pinned its recipe written out (expand.mts), the files as written (`written/`, each used recipe's recipe.json and
 * prompts under `use/<step>/` among them), so it is the hash of the recipe folder as it is on disk (folderContentHash).
 */
export function recipeContentHash(files: Readonly<Record<string, string>>): string {
  const asWritten = Object.hasOwn(files, 'written/recipe.json')
    ? Object.entries(files).filter(([name]) => name.startsWith('written/')).map(([name, text]) => [name.slice('written/'.length), text] as const)
    : Object.entries(files);
  return recipeHash(wordless(Object.fromEntries(asWritten.filter(([name]) => !name.startsWith('presets/')))));
}

/**
 * A run's recipe as the early art compares it: its pinned files, presets included, with the words that change nothing
 * a run does left out (wordless). Kept per pinned files object.
 */
export function sameRecipeHash(pin: { files: Readonly<Record<string, string>> }): string {
  const kept = sameHashes.get(pin.files);
  if (kept !== undefined) return kept;
  const hash = recipeHash(wordless(pin.files));
  sameHashes.set(pin.files, hash);
  return hash;
}
const sameHashes = new WeakMap<object, string>();

/** A recipe.json (its own, as written, or a used recipe's) and a preset, by their names in a recipe's files. */
const RECIPE_JSON_NAME = /(^|\/)recipe\.json$/;
const PRESET_NAME = /(^|\/)presets\/[^/]+\.json$/;

/**
 * A recipe's files with the words that change nothing a run does left out, so rewording never un-proves a recipe nor
 * starts the early art over: the recipe's `title`, `summary`, `from` (a copy's origin) and `stageTitles` (the names its
 * stages are shown by), each step's `title`, each input's `summary` and display fields (label, tier, group, unit,
 * hint, example, picks) and a list's `values`, each rail entry's `label` and which of the two rails it sits on (the
 * option stays), a preset's `summary`. Prompts, options, wiring, variants and scripts stay. A file that does not read as
 * JSON stays as it is.
 */
export function wordless(files: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, text] of Object.entries(files)) {
    if (!RECIPE_JSON_NAME.test(name) && !PRESET_NAME.test(name)) {
      out[name] = text;
      continue;
    }
    let v: unknown;
    try {
      v = JSON.parse(text);
    } catch {
      out[name] = text;
      continue;
    }
    out[name] = JSON.stringify(PRESET_NAME.test(name) ? without(v, ['summary']) : recipeWords(v));
  }
  return out;
}

/** An object without some of its fields (anything else as it is). */
const without = (v: unknown, keys: readonly string[]): unknown => (isRecord(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !keys.includes(k))) : v);

/** An input's fields that are words a person reads (recipe-file.mts InputDisplay) and its summary. */
const INPUT_DISPLAY_KEYS = ['summary', 'label', 'tier', 'group', 'unit', 'hint', 'example', 'picks'];

/** A recipe.json's value without its words (wordless). */
function recipeWords(v: unknown): unknown {
  if (!isRecord(v)) return v;
  // the two rails as one list of option names in order of name: which rail an option sits on is how a page shows it,
  // never what a run does
  const rails = (b: unknown): unknown => {
    if (!isRecord(b) || !isRecord(b.rail)) return b;
    const plain = (list: unknown): unknown[] => (Array.isArray(list) ? list.map((e) => (isRecord(e) && typeof e.option === 'string' ? e.option : e)) : list === undefined ? [] : [list]);
    const { basic, advanced, ...rest } = b.rail;
    const options = [...plain(basic), ...plain(advanced)].map((e) => JSON.stringify(e)).sort().map((e): unknown => JSON.parse(e));
    return { ...b, rail: { ...rest, options } };
  };
  // `from` names the recipe a copy was made from: the game's copy of a recipe is the same recipe while its files are
  const out = without(v, ['title', 'summary', 'from', 'stageTitles']);
  if (!isRecord(out)) return out;
  // an input's display fields (how the request sheet shows it), and the words a list may hold (they refuse a word before
  // a run starts and change nothing a run that starts does)
  if (Array.isArray(v.inputs)) out.inputs = v.inputs.map((i) => without(i, [...INPUT_DISPLAY_KEYS, ...(isRecord(i) && i.type === 'list' ? ['values'] : [])]));
  if (Array.isArray(v.steps)) out.steps = v.steps.map((s) => {
    const step = rails(without(s, ['title']));
    return isRecord(step) && Array.isArray(step.variants) ? { ...step, variants: step.variants.map(rails) } : step;
  });
  return out;
}

/**
 * A recipe folder's content as "proven" compares it, as it is found now: its own recipe.json and prompts, and (by use
 * step, `use/<step>/…`) each recipe its use steps name, as a run pins them (expand.mts runFiles).
 */
export function folderContentHash(files: Readonly<Record<string, string>>, used: ReadonlyMap<string, { folder: { files?: Record<string, string> } }>): string {
  const all: Record<string, string> = { ...files };
  for (const [id, u] of used) for (const [k, v] of Object.entries(u.folder.files ?? {})) if (k === 'recipe.json' || k.startsWith('prompts/')) all[`use/${id}/${k}`] = v;
  return recipeContentHash(all);
}

/**
 * The recipes proven in this game: each recipe id and content hash a sound run of which is sealed approved
 * (soundApprovedRuns: this machine's runs and the committed receipts), with the run, who approved it (the person's
 * approval first, then the agent's, then a stand-in's) and the variants it ran. Derived from the runs, never stored.
 */
export function provenRecipes(projectRoot: string): Array<{ recipe: string; hash: string; run: string; by: string; variants: Readonly<Record<string, string>> }> {
  const out = soundApprovedRuns(projectRoot).map(({ id, header: h, approvals }) => ({
    recipe: h.recipe.id, hash: recipeContentHash(h.recipe.files), run: id,
    by: approvals.find((a) => a.by === 'person')?.by ?? approvals.find((a) => a.by !== 'stand-in')?.by ?? approvals[0].by,
    variants: h.variants,
  }));
  // the person's approval first, then the agent's, then a stand-in's
  const rank = (by: string) => (by === 'person' ? 0 : by === 'stand-in' ? 2 : 1);
  return out.sort((a, b) => rank(a.by) - rank(b.by));
}
