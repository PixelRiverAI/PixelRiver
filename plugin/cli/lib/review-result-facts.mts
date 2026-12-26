// What the approval of a recipe run's result (./review-result.mts) says of the result and its run, from the run's
// record: each check with its outcome in words, how it was made (the recipe, the run it was forked from, its parts, what
// it uses, its notes), why it comes to the person, each stage of the strip with its steps' facts (from the Workshop's
// digest), the result's clip (its frame data) and its model (a .glb as the 3D viewer opens it). The page's own code
// (./review-result.page.mjs) shows them; the approval's data puts them together.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { foldCase } from './paths.mts';
import { pathHolds, replacesMisfit } from './recipes/shipping.mts';
import { costWords, fileSrc, noteWords, pictureSrc, providerName, ruleWords, sizeOf, takeThere } from './recipe-home.mts';
import { groupResultOf } from './recipes/run-header.mts';
import type { ResultWait, StageWord } from './recipe-home.mts';
import { clipCheckRead, clipFromFrames, readDigest, runTag, thingOfRun, workshopThing } from './recipes/workshop-data.mts';
import type { StepDigest } from './recipes/workshop-data.mts';
import { workshopLogic } from './workshop-logic.page.mjs';
import { isRecord } from './guards.mts';
import { readRun } from './recipes/receipts.mts';
import type { CheckWords, ClipData, ModelData, StageFacts, StepFacts, StepWho } from './review-result.page.mjs';
import { currentTake } from './recipes/takes.mts';
import { readFrameData } from './sprite-frames.mts';
import { readAssetMeta } from './services/provenance.mts';
import { previewScale } from './review-take.mts';
import type { ApprovalRule } from './recipes/approval.mts';
import type { RunEvent } from './recipes/run-events.mts';
import { plainPromise } from './recipes/stepper.mts';

type Env = Readonly<Record<string, string | undefined>>;

/** The Workshop's words (one table for the measures and the options, shared with its pages). */
const W = workshopLogic();

/** A run's thing as the Workshop has it, read once however often it is asked (the parts of one piece of work ask alike). */
export function thingRead(root: string, run: string, env: Env): () => ReturnType<typeof workshopThing> {
  let read: { th: ReturnType<typeof workshopThing> } | null = null;
  return () => {
    if (!read) {
      const id = thingOfRun(root, run, { env });
      read = { th: id ? workshopThing(root, id, { env }) : null };
    }
    return read.th;
  };
}
/**
 * The run of this game whose file the result's path holds now, by its number in the thing, and that file's picture
 * (null when the path holds this run's own file, none, or a file no run of the thing shipped there).
 */
export function inGameNow(root: string, run: string, rel: string, env: Env, thing: () => ReturnType<typeof workshopThing> = thingRead(root, run, env)): { n: number | null; run: string | null; hash: string; src: string | null } | null {
  const holds = pathHolds(root, rel);
  if (holds.at !== 'file') return null;
  const th = thing();
  const key = (p: string) => foldCase(p.replace(/\\/g, '/').replace(/^(\.\/)+/, ''));
  const l = th?.loads.find((x) => key(x.path) === key(rel) && x.file === 'there') ?? null;
  if (l && l.run === run) return null;
  const n = l && l.run ? (th?.lanes.find((x) => x.run === l.run)?.n ?? null) : null;
  let bytes = -1;
  try {
    bytes = statSync(path.join(root, ...rel.split('/'))).size;
  } catch {
    bytes = -1;
  }
  return { n, run: l && l.run ? l.run : null, hash: holds.hash, src: bytes >= 0 ? pictureSrc(root, { kind: 'shipped', path: rel, hash: holds.hash, bytes }) : null };
}

/**
 * What is in the way at a result's path now: the file of another run of the thing, or any other file (null: none, or
 * the result's own bytes). `named`: what an approval given on a page that says it replaces that file names, so the ship
 * retires it while it is the one shown: its hash, and the run whose files are there as it shipped them (null: a file
 * recorded by hand, or one of another thing); `n`: that run's number. `named` null: the file stays (PixelRiver has no
 * record of it, or a file beside it is another's), so an approval needs another path.
 */
export function inTheWay(root: string, w: ResultWait, rel: string | null, now: ReturnType<typeof inGameNow>): { n: number | null; named: { run: string | null; hash: string } | null } | null {
  const there = rel !== null ? pathHolds(root, rel) : null;
  if (rel === null || !there || there.at === 'none') return null;
  if (there.at !== 'file') return { n: null, named: null };
  const { hash } = there;
  const same = hash === w.take?.hash;
  const recorded = readAssetMeta(root, rel) !== null;
  // whether it and the files beside it are the named run's (none named: nothing beside it is in the way)
  const fits = (run: string | null) => replacesMisfit(root, w.cur, w.result, rel, { run, hash }) === null;
  if (now && now.run !== null && now.n !== null && (same || recorded) && fits(now.run)) return { n: now.n, named: { run: now.run, hash } };
  if (!fits(null)) return { n: null, named: null };
  return same ? null : { n: null, named: recorded ? { run: null, hash } : null };
}

/**
 * The measures a failed check names (its finish's `details.failed`: each measure and the value asked), or none; a clip
 * check's by the names its rows give them (clipCheckRead: the widest and tallest frame, never the sheet's size).
 */
function failedOf(fin: RunEvent): Array<{ measure: string; limit: string | number | null }> {
  const d = isRecord(fin.details) ? fin.details.failed : null;
  const named = Array.isArray(d) ? d.flatMap((x) => (isRecord(x) && typeof x.measure === 'string' ? [{ measure: x.measure, limit: typeof x.limit === 'string' || typeof x.limit === 'number' ? x.limit : null }] : [])) : [];
  const measured: Record<string, string | number | boolean> = {};
  if (isRecord(fin.measured)) for (const [k, v] of Object.entries(fin.measured)) if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') measured[k] = v;
  const limits = isRecord(fin.details) && isRecord(fin.details.limits) ? fin.details.limits : {};
  return clipCheckRead(measured, {}, named, limits.scale).failed.map(({ measure, limit }) => ({ measure, limit }));
}

/** What it uses, as the dock says it: "nothing", "OpenAI", "a paid service". */
function usesWords(cost: string): string {
  const m = /^Uses your (.+?) accounts?\./.exec(cost);
  if (m) return m[1];
  if (cost.startsWith('Uses a paid service')) return 'a paid service';
  if (cost.startsWith('This run spends nothing more')) return 'nothing more';
  return 'nothing';
}

/** What a sprite check measures, in a person's words, by the field it fills. */
const MEASURED: Readonly<Record<string, (v: string | number | boolean) => string>> = Object.freeze({
  semiTransparent: (v) => `${v} semi-transparent pixel${v === 1 ? '' : 's'}`,
  colours: (v) => `${v} colour${v === 1 ? '' : 's'}`,
  grid: (v) => `its pixel grid gives ${v}`,
  offPalette: (v) => `${v} pixel${v === 1 ? '' : 's'} off the palette`,
});

/** What a check measured, in plain words: `16×16 px · every pixel fully see-through or fully solid · 3 colours`. */
export function measuredWords(m: unknown): string {
  if (typeof m !== 'object' || m === null || Array.isArray(m)) return '';
  const e = Object.fromEntries(Object.entries(m));
  const parts: string[] = [];
  if (typeof e.width === 'number' && typeof e.height === 'number') parts.push(`${e.width}×${e.height} px`);
  for (const [k, v] of Object.entries(e)) {
    if ((k === 'width' || k === 'height') && parts.length) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') parts.push(Object.hasOwn(MEASURED, k) ? MEASURED[k](v) : plainPromise(k, v));
  }
  return parts.slice(0, 4).join(' · ');
}

/** What a check measured in a few numbers: its size (or a frame's) and its colours. */
function shortMeasured(m: unknown): string {
  if (!isRecord(m)) return '';
  const size = typeof m.frameSize === 'string' ? m.frameSize.replace('x', '×') : typeof m.width === 'number' && typeof m.height === 'number' ? `${m.width}×${m.height}` : null;
  return [size, typeof m.frames === 'number' ? `${m.frames} frames` : null, typeof m.colours === 'number' ? `${m.colours} colours` : null].filter(Boolean).join(' · ');
}


/**
 * Each check of the run with an outcome: its title, whether it passed, and what it found in words. A check a fork
 * reused passed in the run it came from (only a step that finished done is reused): said so, with what it measured
 * there when that run is on this machine.
 */
export function checksOf(root: string, w: ResultWait, env: Env): CheckWords[] {
  const out: CheckWords[] = [];
  // of a run with several results, the checks of this one: those that read it or what it is made from
  const view = w.cur.view.results.find((r) => r.name === w.result);
  const several = w.cur.view.results.length > 1;
  for (const s of w.cur.view.steps) {
    if (s.kind !== 'check' || (several && !view?.checks.includes(s.id))) continue;
    const m = w.cur.model.steps.get(s.id);
    if (m?.reused) {
      const from = isRecord(m.reused.from) ? m.reused.from : {};
      const there = typeof from.run === 'string' ? readRun(root, from.run)?.events.findLast((e) => e.type === 'step-finished' && e.step === from.step && e.attempt === from.attempt) : undefined;
      const measured = measuredWords(there?.measured);
      // as short as a check that ran; the run it was kept from by its number, never its id
      const tag = typeof from.run === 'string' ? runTag(root, from.run, { env }) : null;
      const short = shortMeasured(there?.measured);
      out.push({ step: s.id, title: W.titleHead(s.title, s.id), pass: true, short: null, words: `kept${short ? ` · ${short}` : ''}`, long: `${s.title}: passed in ${tag ? `Run ${tag.n}` : 'the run it was forked from'}, and kept from there${measured ? `: ${measured}` : ''}` });
      continue;
    }
    const fin: RunEvent | null = m?.attempts.filter((a) => !a.stale && a.finished).at(-1)?.finished ?? null;
    if (!fin || (fin.outcome !== 'pass' && fin.outcome !== 'fail')) continue;
    const pass = fin.outcome === 'pass';
    const err = typeof fin.error === 'object' && fin.error !== null ? Reflect.get(fin.error, 'message') : null;
    const measured = measuredWords(fin.measured);
    // what it warns of (a passing check may: the drift of a clip), in its own words
    const warned = (view?.warnings ?? []).filter((x) => x.startsWith(`check ${s.id}: `)).map((x) => noteWords(x.slice(`check ${s.id}: `.length).replace(/^warning:\s*/i, '')) ?? '').filter(Boolean);
    // a line is the check's name and a short measure: a failed one's measure is said once, in the verdict bar, and
    // every sentence (what failed, what it warns of) is the line's title
    // a failed check says what it failed on, with the value asked (the approval page is where it is decided): the
    // measures it names, else what its measures show, else its code in words; never a warning count in its place
    const named = pass ? [] : failedOf(fin);
    const code = typeof fin.error === 'object' && fin.error !== null ? Reflect.get(fin.error, 'code') : null;
    // the Workshop's words; a check that named none: the one reading of what it measured, as the data reads it
    const short = pass ? null : W.failWords({ check: s.id, code: typeof code === 'string' ? code : null, measures: named.length ? named : W.measuresFrom(fin.measured, fin.resolved) }, true);
    const said = pass ? (shortMeasured(fin.measured) || 'passed') : (short ?? '');
    out.push({ step: s.id, title: W.titleHead(s.title, s.id), pass, short, words: `${said}${pass && warned.length ? `${said ? ' · ' : ''}${warned.length === 1 ? '1 warning' : `${warned.length} warnings`}` : ''}`, long: `${s.title}: ${pass ? `passed${measured ? `: ${measured}` : ''}` : `${noteWords(err) ?? 'it did not pass'}${measured ? `. What it measured: ${measured}` : ''}`}${warned.length ? `; it warns: ${warned.join('; ')}` : ''}` });
  }
  return out;
}

/**
 * A fork's line: the run it was forked from and at which step, what it kept from there, and what it changed (each option
 * and input whose value differs from that run's), or null for a run that is no fork.
 */
function forkWords(root: string, w: ResultWait, env: Env): string | null {
  const h = w.cur.header;
  if (h.parent === null) return null;
  const p = readRun(root, h.parent.run)?.header;
  const changed: string[] = [];
  if (p?.kind === 'recipe') {
    for (const [step, opts] of Object.entries(h.options)) {
      const before = Object.hasOwn(p.options, step) ? p.options[step] : {};
      const type = w.cur.model.steps.get(step)?.contract?.id ?? null;
      for (const [k, v] of Object.entries(opts)) if (JSON.stringify(v) !== JSON.stringify(Object.hasOwn(before, k) ? before[k] : undefined)) changed.push(`${W.optionWords(type, k)} ${typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : 'changed'}`);
    }
    for (const [k, v] of Object.entries(h.inputs)) if (JSON.stringify(v) !== JSON.stringify(Object.hasOwn(p.inputs, k) ? p.inputs[k] : undefined)) changed.push(`${k} ${typeof v === 'string' ? v : 'given anew'}`);
  }
  const tag = runTag(root, h.parent.run, { env });
  const stage = w.cur.view.steps.find((s) => s.id === h.parent?.step)?.stage ?? h.parent.step;
  return `${tag ? `Run ${tag.n}` : 'a run'} · ${W.cap(stage)}${changed.length ? ` · ${changed.slice(0, 4).join(', ')}` : ''}`;
}

/**
 * How the result was made, at most five rows of a label and a value: the recipe by its title (its preset when it is not
 * the default), the run it was forked from and what changed, its parts (approved with it, shipped beside it), what it
 * uses, and the notes of the step that made it, whole (a resample to the size on purpose says it is not true pixel art).
 */
export function madeOf(root: string, w: ResultWait, env: Env): Array<[string, string]> {
  const r = w.cur.model.recipe;
  const h = w.cur.header;
  const rows: Array<[string, string]> = [['Recipe', `${r.title}${h.preset && h.preset !== 'default' ? ` · ${h.preset}` : ''}`]];
  const fork = forkWords(root, w, env);
  if (fork) rows.push(['From', fork]);
  const parts = w.cur.view.results.find((x) => x.name === w.result)?.parts ?? [];
  if (parts.length) rows.push(['With', `${parts.map((p) => p.name).join(', ')}, beside it`]);
  rows.push(['Uses', usesWords(costWords(w.cur))]);
  const notes = (w.cur.view.results.find((x) => x.name === w.result)?.notes ?? []).map((n) => noteWords(n)).filter((n): n is string => Boolean(n));
  if (notes.length) rows.push(['Note', notes.join('; ')]);
  return rows;
}

/**
 * A .glb result as the 3D viewer opens it: its address, its faces and clip names as measured, and its height in metres
 * where the run has one (the newest step that resolved or measured a `height`: a mark, a pack, a check); else null.
 */
export function modelOf(w: ResultWait): ModelData | null {
  const f: unknown = w.take?.facts;
  const src = fileSrc(w.slots.sprite);
  if (!isRecord(f) || f.kind !== 'mesh' || f.format !== 'glb' || src === null) return null;
  let height: number | null = null;
  for (const s of w.cur.model.steps.values()) {
    const fin: RunEvent | null = s.attempts.filter((a) => !a.stale && a.finished).at(-1)?.finished ?? null;
    for (const from of [fin?.resolved, fin?.measured]) {
      const v: unknown = isRecord(from) ? from.height : undefined;
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) height = v;
    }
  }
  return { src, faces: typeof f.faces === 'number' ? f.faces : null, height, clips: Array.isArray(f.clips) ? f.clips.filter((c: unknown): c is string => typeof c === 'string') : [] };
}

/** A sound result's address, as the pages play one, or null (no sound, or its file is not on this machine). */
function soundSrc(root: string, w: ResultWait): string | null {
  const t = w.take;
  if (!t || !isRecord(t.facts) || t.facts.kind !== 'audio') return null;
  return pictureSrc(root, { kind: 'take', run: t.run ?? w.run, take: t.take, hash: t.hash, bytes: t.bytes }, 'sound');
}

/**
 * How the pages show a result: a picture (its size), a model in the 3D viewer, a sound to play; else `file`, which they
 * cannot show (any other kind of file, or one that is not on this machine).
 */
export function shownAs(root: string, w: ResultWait): { as: 'picture' | 'model' | 'sound' | 'file'; src: string | null; size: { w: number; h: number } | null } {
  const src = w.slots.sprite ? fileSrc(w.slots.sprite) : null;
  const size = w.take ? sizeOf(w.take.facts) : null;
  const sound = w.take ? soundSrc(root, w) : null;
  if (src !== null && size) return { as: 'picture', src, size };
  if (modelOf(w)) return { as: 'model', src, size: null };
  return sound !== null ? { as: 'sound', src: sound, size: null } : { as: 'file', src: null, size };
}

/** The part a result is of one piece of work, by its name, or null. */
export function partName(w: ResultWait): string | null {
  const of = groupResultOf(w.cur.header, w.result);
  return of !== null ? w.result.slice(of.length + 1) : null;
}

/** Who did a step, in words: "you", "your agent", "PixelRiver". */
const WHO_WORDS: Readonly<Record<StepWho, string>> = Object.freeze({ person: 'you', agent: 'your agent', pixelriver: 'PixelRiver' });

/**
 * One step's facts for its stage's details, from the Workshop's digest of the run (the facts `recipe status` and the
 * Workshop's dock show): what it is and who did it (a pick by who picked), its state in the strip's words, its newest
 * try's seconds and its tries, the run it was kept from, what its current take measured, a check's measures each with
 * pass or fail, what it used (a provider by name, its paid calls), its takes as pictures (the newest eight), and what
 * failed in the words that came back. A fact the run does not hold is left out.
 */
function stepFacts(root: string, w: ResultWait, d: StepDigest, all: readonly StepDigest[], stage: StageWord, env: Env): StepFacts {
  const m = w.cur.model.steps.get(d.id);
  const is: StepFacts['is'] = d.kind === 'check' ? 'check' : d.kind === 'choose' ? 'pick' : d.kind === 'agent' ? 'agent' : d.kind === 'service' ? 'service' : 'command';
  const pickBy = d.pick?.by ?? null;
  const who: StepWho | null = d.state === 'skipped' || (d.attempts.length === 0 && d.pick === null && d.madeIn === null) ? null
    : is === 'pick' ? (pickBy === 'person' ? 'person' : pickBy === 'agent' || pickBy === 'stand-in' ? 'agent' : pickBy === null ? null : 'pixelriver')
      : is === 'agent' ? 'agent' : 'pixelriver';
  const tries = d.attempts.filter((a) => !a.stale);
  const last = tries.at(-1) ?? null;
  const seconds = last?.seconds ?? null;
  const tag = d.madeIn ? runTag(root, d.madeIn, { env }) : null;
  const rows: Array<[string, string]> = [];
  const cur = d.takes.find((t) => t.key === d.current) ?? (d.takes.length === 1 ? d.takes[0] : null);
  const f = cur?.facts ?? null;
  if (f && f.w !== null && f.h !== null) rows.push(['Size', `${f.w}×${f.h}`]);
  if (f && f.colours !== null) rows.push(['Colours', String(f.colours)]);
  if (f && f.frames !== null && f.frames > 1) rows.push(['Frames', String(f.frames)]);
  if (is === 'pick' && d.pick?.take) rows.push(['Picked', `take ${d.pick.take.split('@')[0]}`]);
  if (is !== 'pick' && d.takes.length > 1) rows.push(['Takes', String(d.takes.length)]);
  if (tries.length > 1) rows.push(['Tries', String(tries.length)]);
  // what it used: the provider its tries called (paid steps), and how many paid calls went out
  const providers = new Set<string>();
  for (const a of m?.attempts ?? []) {
    const p = a.finished?.provider;
    if (m?.contract?.paid === true && isRecord(p) && typeof p.id === 'string') providers.add(providerName(p.id));
  }
  if (providers.size) rows.push(['Uses', [...providers].join(', ')]);
  const paid = tries.filter((a) => a.paidCall).length;
  if (paid) rows.push(['Paid calls', String(paid)]);
  if (m?.contract?.command && (is === 'command' || is === 'check' || is === 'service')) rows.push(['Ran', m.contract.command]);
  if (is === 'pick' && d.pick?.why) rows.push(['Why', `“${d.pick.why}”`]);
  // a check: each measure, failed where it named it so or where its measures show it against what was asked (a size
  // named whole fails its width or height); a named measure it did not measure is a failed row of what was asked
  const fin = m?.attempts.filter((a) => !a.stale && a.finished).at(-1)?.finished ?? null;
  const fails = d.check?.outcome === 'fail' ? [...d.check.failed, ...W.measuresFrom(fin?.measured, fin?.resolved)] : [];
  const failed = new Set(fails.map((x) => x.measure));
  // a failed check that named no measure: no measure is marked, and what it said is its error
  const unsaid = d.check?.outcome === 'fail' && !fails.length;
  const checks: StepFacts['checks'] = [];
  if (d.check && d.stepType === 'model.check') {
    // Share the Workshop's units and comparisons. A fact like joint count may have no requested limit.
    for (const r of W.checkRows(d.check, { measures: fails })) {
      checks.push({ name: r.label, value: [r.value, r.limit].filter(Boolean).join(' · '), pass: unsaid || r.state === 'info' ? null : r.state === 'ok' });
    }
  } else if (d.check) {
    for (const [k, v] of Object.entries(d.check.measured)) checks.push({ name: W.measureWords(k), value: String(v), pass: unsaid ? null : !failed.has(k) });
    const measuredKeys = new Set(Object.keys(d.check.measured));
    for (const x of fails) {
      if (measuredKeys.has(x.measure)) continue;
      measuredKeys.add(x.measure);
      checks.push({ name: W.failMeasureWords(x.measure), value: W.limitWords(x.measure, x.limit), pass: false });
    }
  }
  // a pick's picture: the take it picked, among the takes of the step it reads
  const picked = is === 'pick' && d.pick?.take ? all.filter((x) => d.reads.includes(x.id)).flatMap((x) => x.takes).filter((t) => t.key === d.pick?.take) : [];
  const pics = (is === 'pick' ? picked : d.takes.slice(-8)).flatMap((t) => {
    const src = t.facts?.kind === 'image' || t.facts?.w ? pictureSrc(root, { kind: 'take', run: t.holder, take: t.take, hash: t.hash, bytes: t.bytes }) : null;
    return src && t.facts && t.facts.w !== null && t.facts.h !== null ? [{ src, w: t.facts.w, h: t.facts.h, label: `${W.cap(stage.word)} · take ${t.attempt}${t.index !== null ? `.${t.index}` : ''}`, current: is === 'pick' || t.key === d.current }] : [];
  });
  const err = last?.error && (d.state === 'failed' || d.state === 'unclear') && is !== 'check' ? `${W.codeWords(last.error.code)}: ${last.error.message}`
    : unsaid && d.check ? (d.check.misses.join('; ') || (d.check.code ? W.codeWords(d.check.code) : '') || null) : null;
  const says = d.state === 'done' ? (is === 'check' ? (d.check?.outcome === 'fail' ? 'failed' : 'passed') : is === 'pick' ? 'picked' : 'done') : d.state === 'skipped' ? 'skipped' : d.state === 'failed' ? 'failed' : d.state;
  return { id: d.id, title: W.titleHead(d.title, d.id), is, who, says: d.madeIn ? 'kept' : says, tone: stage.tone, seconds, took: seconds !== null ? W.dur(seconds) : null, tries: tries.length, kept: tag ? `Run ${tag.n}` : d.madeIn ? 'an earlier run' : null, rows, checks, pics, error: err };
}

/**
 * Each stage of the strip with its steps' facts, in the strip's order (the run's steps, those that share a stage word
 * one), and its tip in one line: its state, who did it, how long it took where the run knows. The strip's last stage is
 * the person's approval: who is "you", and it has no steps of the run.
 */
export function stageFactsOf(root: string, w: ResultWait, stages: readonly StageWord[], env: Env): StageFacts[] {
  const digest = readDigest(root, w.run);
  const groups: StepDigest[][] = [];
  for (const s of digest.steps) {
    const last = groups.at(-1);
    if (last && last[0].stage === s.stage) last.push(s);
    else groups.push([s]);
  }
  return stages.map((stage, i) => {
    const steps = (groups[i] ?? []).map((d) => stepFacts(root, w, d, digest.steps, stage, env));
    const who = [...new Set(i >= groups.length ? ['person' as const] : steps.flatMap((s) => (s.who ? [s.who] : [])))];
    const secs = steps.reduce<number | null>((a, s) => (s.seconds === null ? a : (a ?? 0) + s.seconds), null);
    const tip = [stage.word, stage.says || (stage.tone === 'later' ? 'not yet' : stage.tone === 'skipped' ? 'skipped' : ''), who.map((x) => WHO_WORDS[x]).join(', '), steps.some((s) => s.kept) ? '' : secs !== null ? W.dur(secs) : ''].filter(Boolean).join(' · ');
    return { tip, who, steps };
  });
}

/** Why the result comes to the person, in at most four words each, and whole. */
export function whyYou(rule: { rule: ApprovalRule | null; unconfirmed: boolean }, aspect: string | null, unread: boolean): Array<{ say: string; long: string; fail: boolean }> {
  // a failure is said in its check's row and in the verdict bar, not here again
  const out: Array<{ say: string; long: string; fail: boolean }> = [];
  if (unread) return [...out, { say: 'settings unread', long: 'Your game\'s settings could not be read, so this comes to you.', fail: false }];
  const mode = rule.rule === null ? null : aspect !== null && Object.hasOwn(rule.rule.aspects, aspect) ? rule.rule.aspects[aspect] : rule.rule.mode;
  const say = rule.rule === null ? (rule.unconfirmed ? 'rule not confirmed' : 'no rule yet') : mode === 'all' ? 'your rule: all' : mode === 'early' ? 'early art' : mode === 'none' ? 'your agent approves' : 'your own rule';
  return [...out, { say, long: ruleWords(rule.rule, aspect, rule.unconfirmed), fail: false }];
}

/**
 * The result's clip: the first of its parts that reads as frame data whose frames fit its sheet (`sheet`: the result's
 * size), with the whole number it plays at (the game's scale, else a preview scale for one frame) and its caption; null
 * for a result with none.
 */
export function clipOf(root: string, w: ResultWait, sheet: { w: number; h: number } | null, game: { k: number; known: boolean }): ClipData | null {
  if (!sheet) return null;
  for (const part of w.cur.view.results.find((r) => r.name === w.result)?.parts ?? []) {
    const t = part.take ? currentTake(w.cur.model, part.take.step, part.take.output) : null;
    const file = t ? takeThere(root, w.cur, t) : null;
    if (!file) continue;
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const read = readFrameData(value);
    if ('problem' in read) continue;
    const clip = clipFromFrames(read.data, sheet, game.known ? game.k : previewScale(read.data.frameWidth, read.data.frameHeight), game.known);
    if (clip) return clip;
  }
  return null;
}
