// The expander: a recipe as written, whose steps may run for each item of a list input (`each`) or be another recipe
// (`use`), written out as a plain recipe of tool, check, agent and choose steps. A run pins what this writes (its
// recipe.json and the prompts it reads), so every later reader (the store, the model, the stepper, choices, shipping,
// Home, the Library) reads plain steps and never this module; an old run reads the same whatever this module becomes.
//
// A group (the steps of one list, standing together) is written out item by item: all of item 1's steps, then item 2's,
// each as `<written id>-<item>`. In a step of the group `$item` (a `with` value, a retry's `set`) is the item, and
// `{{item}}` in its prompt is written in (the prompt pinned as `prompts/each/<step>/<file>`); a reference to a step of
// the same group names the same item's step, one outside it is shared. A result that comes from a group step is one
// result per item, `<name>-<item>`. A list not given has no items: its steps and results are not there.
//
// A use step's recipe joins as `<use id>-<inner id>` for each of its steps but its evidence steps (pictures for review),
// with the use step's stage and its own titles. What names an inner input is written to what the use step binds it to:
// a reference in `needs` to the outer references, a `with` value, a promise, a `when`, a retry's `set` and a prompt's
// placeholder to the outer input or the literal (a prompt pinned as `prompts/use/<use id>/<file>`). What an unbound
// optional input decides is decided here: its references resolve to nothing (a step whose required file only it gives
// is never run, so it is not written, nor what only reads it), a `when` on it keeps or drops its step, a prompt line
// that fills it in is left out, an option it sets keeps the type's default; an inner group whose list is unbound is not
// written. The inner recipe's results are the use step's outputs: `$step.<use id>.<result>` (and `$step.<use id>` when
// it has one) names the inner result's references, and an outer result from it with no parts of its own has the inner
// result's parts. Nothing inner is a result of the outer recipe. A result's parts are written as its references are.
//
// A list decides more than its group: a step whose `when` asks whether a list input was given (`{ "input": <list>,
// "given": … }`), and that no other step reads, is written only where that holds, with its results and without the
// condition (the custom recipe's one file, or a step for each of its parts).
//
// With no inputs (`recipe check`, `recipe show`), each group is written once with a stand-in item of its list's type and
// its steps keep their written ids, so every wiring rule runs on what a run would hold.
import { isRecord } from '../guards.mts';
import { ITEM_REF, MAX_STEP_ID, parseRef, PLACEHOLDER_RE, placeholders } from './recipe-file.mts';
import type { ListOf, Preset, Recipe, RecipeFolder, RecipeInput, RecipeProblem, RecipeResult, RecipeStep, ResultPart, StepBody, Variant, When } from './recipe-file.mts';
import { stepType } from './step-types.mts';
import type { FactValue, InputFact } from './step-types.mts';

/** The longest name a result may have once written out (a run's events and choices hold it). */
export const MAX_RESULT_NAME = 40;
/** The most steps a recipe may be written out to: every status, hook and page reads a run's steps. */
export const MAX_EXPANDED_STEPS = 400;

/**
 * The refusal of a recipe that is `count` steps written out, past MAX_EXPANDED_STEPS (`expanded-too-many`), or null.
 * `lists`: how its lists were counted (one item each, as a check counts them; the items given; or it has none).
 */
export function tooManySteps(recipe: Pick<Recipe, 'id'>, count: number, lists: 'one' | 'given' | 'none' = 'none'): RecipeProblem | null {
  if (count <= MAX_EXPANDED_STEPS) return null;
  const how = lists === 'one' ? ' written out with one item for each list' : lists === 'given' ? ' written out for these inputs' : '';
  return {
    code: 'expanded-too-many', where: { field: 'steps' },
    message: `recipe ${recipe.id}${how} is ${count} steps, more than the ${MAX_EXPANDED_STEPS} a run may have`,
    fix: `fewer steps${lists === 'none' ? '' : ' for each item'}${lists === 'given' ? ', or fewer items' : ''}: split the recipe, or make it use another`,
  };
}
/** A used recipe as the checker found and checked it: its parsed steps and its folder (prompts, files). */
export type UsedRecipe = { recipe: Recipe; folder: RecipeFolder };
/** The items of each list input (a run's), or `stand-in`: one item of each list's type, written ids kept. */
export type Items = 'stand-in' | Readonly<Record<string, readonly string[]>>;
/** One written-out step of a group: its item and its id. */
export type Instance = { item: string; id: string };
export type Expansion = {
  /** The plain recipe: no `each`, no `use`, no `$item`. */
  recipe: Recipe;
  /** Every prompt the plain recipe can read: the folder's own and each copy written here. */
  prompts: Map<string, string>;
  problems: RecipeProblem[];
  /** For each group step (by its written id), its written-out steps in item order. */
  groups: Map<string, Instance[]>;
  /** For each result that comes from a group (by its written name), the result of each item. */
  results: Map<string, Array<{ item: string; name: string }>>;
  /** For each use step, the ids of the steps its recipe became. */
  uses: Map<string, string[]>;
};

/** Whether a recipe as written has a group or a use step, and so must be written out before a run pins it. */
export const needsExpansion = (recipe: Recipe): boolean => recipe.steps.some((s) => s.each !== undefined || s.use !== undefined);

/** The item a group is checked with when there are no inputs: one of its list's type. */
export const standInItem = (of: ListOf | undefined): string => (of === 'size' ? '16x16' : 'item');

const ITEM_PLACEHOLDER_RE = /\{\{\s*item\s*\}\}/g;
const bare = <T,>(): Record<string, T> => Object.create(null);
const own = <T,>(rec: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(rec, key) ? rec[key] : undefined);
/** A prompt's file name without its folder (`prompts/paint.md`: `paint.md`). */
const baseOf = (file: string) => file.slice(file.lastIndexOf('/') + 1);
const bodiesOf = (s: RecipeStep): StepBody[] => (s.body ? [s.body] : (s.variants ?? []));

/** What a use step binds one inner input to: outer references (a file), an outer input, a literal, or nothing. */
type Binding = { kind: 'refs'; refs: string[] } | { kind: 'input'; name: string } | { kind: 'literal'; value: unknown } | { kind: 'none' };

/** Whether a step type's input port must have a file (agent work declares none: its ports are never required here). */
function portRequired(body: StepBody, port: string): boolean {
  if (body.kind !== 'tool' && body.kind !== 'check') return false;
  const t = body.type === null ? null : stepType(body.type);
  return t?.inputs.some((i) => i.name === port && !i.optional) ?? false;
}

/** A body copied, every keyed record without a prototype. */
function copyBody<B extends StepBody>(b: B): B {
  const needs = bare<string[]>();
  for (const [k, v] of Object.entries(b.needs)) needs[k] = [...v];
  const w = bare<unknown>();
  for (const [k, v] of Object.entries(b.with)) w[k] = structuredClone(v);
  const retry = b.retry ? { ...b.retry, on: b.retry.on ? [...b.retry.on] : null, set: b.retry.set ? Object.assign(bare<unknown>(), structuredClone(b.retry.set)) : null } : null;
  const outputs = b.outputs ? b.outputs.map((o) => ({ ...o, promises: Object.assign(bare<FactValue | InputFact>(), structuredClone(o.promises)) })) : null;
  const rail = { basic: [...b.rail.basic], advanced: [...b.rail.advanced], ...(b.rail.labels ? { labels: { ...b.rail.labels } } : {}) };
  return { ...b, needs, with: w, retry, outputs, rail };
}

/**
 * The written recipe as a plain one (see the module's head). `prompts` are the written recipe's own; `used` each use
 * step's recipe, found and checked; `items` the lists' items, or `stand-in`. The checker's rules on groups and use steps
 * have passed; what only the items can show is a problem here: a written-out id longer than a step id may be, or equal
 * to another written-out id or any written id, a written-out result name longer than MAX_RESULT_NAME, and more than
 * MAX_EXPANDED_STEPS steps written out (`expanded-too-many`: with `stand-in`, one item a list), which writes
 * nothing out.
 */
export function expandRecipe(written: Recipe, prompts: ReadonlyMap<string, string>, used: ReadonlyMap<string, UsedRecipe>, items: Items): Expansion {
  const standIn = items === 'stand-in';
  const problems: RecipeProblem[] = [];
  const out: Expansion = { recipe: written, prompts: new Map(prompts), problems, groups: new Map(), results: new Map(), uses: new Map() };
  const byId = new Map(written.steps.map((s) => [s.id, s] as const));
  const inputs = new Map(written.inputs.map((i) => [i.name, i] as const));
  const groupOf = (id: string): string | null => byId.get(id)?.each ?? null;
  const itemsOf = (list: string): readonly string[] => (standIn ? [standInItem(inputs.get(list)?.of)] : (own(items, list) ?? []));
  const instId = (id: string, item: string) => (standIn ? id : `${id}-${item}`);
  /** Every step a step names: what it reads, picks among, waits on or is retried until, and a use step's bindings. */
  const stepsNamedBy = (s: RecipeStep): string[] => {
    const refs = [...bodiesOf(s).flatMap((b) => Object.values(b.needs).flat()), ...Object.values(s.use?.inputs ?? {}).flat(), ...Object.values(s.skip ?? {})];
    const byRef = refs.flatMap((ref) => {
      const r = typeof ref === 'string' ? parseRef(ref) : null;
      return r?.kind === 'step' ? [r.step] : [];
    });
    const byId = bodiesOf(s).flatMap((b) => [b.from?.split('.')[0], b.retry?.until]);
    return [...byRef, ...[...byId, s.when && 'step' in s.when ? s.when.step : null, s.when && 'runs' in s.when ? s.when.runs : null].filter((x) => typeof x === 'string')];
  };
  const partOf = new Set(written.results.flatMap((r) => (r.parts ?? []).flatMap((x) => {
    const p = parseRef(x.from);
    return p?.kind === 'step' ? [p.step] : [];
  })));
  /** The steps whose `when` a list alone decides (see the head): what is written of them has no condition left. */
  const byList = new Map(written.steps.flatMap((s) => {
    if (!s.when || !('given' in s.when) || inputs.get(s.when.input)?.type !== 'list') return [];
    if (partOf.has(s.id) || written.steps.some((x) => stepsNamedBy(x).includes(s.id))) return [];
    return [[s.id, (itemsOf(s.when.input).length > 0) === s.when.given] as const];
  }));
  const off = new Set(standIn ? [] : [...byList].flatMap(([id, holds]) => (holds ? [] : [id])));
  // named by a preset or a flag, such a step stands for none
  for (const id of off) out.groups.set(id, []);
  const writtenIds = new Set(written.steps.map((s) => s.id));
  const taken = new Set<string>();
  const problem = (code: string, where: RecipeProblem['where'], message: string, fix: string) => problems.push({ code, where, message, fix });
  /** A written-out id: within the length, not another's. */
  const claim = (id: string, from: string, how: string) => {
    if (id.length > MAX_STEP_ID) problem('expanded-id-too-long', { step: from }, `step ${from} ${how} becomes ${id}, longer than the ${MAX_STEP_ID} characters a step id may have`, 'shorten the step\'s id, or the item');
    else if (taken.has(id) || (writtenIds.has(id) && !(standIn && id === from))) problem('expanded-id-taken', { step: from }, `step ${from} ${how} becomes ${id}, which is already the id of a step`, 'rename the step, so no written-out id is another step\'s');
    taken.add(id);
  };

  // each use step's recipe written out first: its steps, and its results' references
  const inner = new Map<string, { steps: RecipeStep[]; results: Map<string, string[]>; parts: Map<string, ResultPart[]> }>();
  for (const u of written.steps) {
    if (!u.use) continue;
    const ur = used.get(u.id);
    if (!ur) continue;
    inner.set(u.id, useSteps(u, ur, out, (ref) => outerRefs(ref, null), problem));
  }

  /** An outer reference with the item in force (null outside a group): one or more references (a use step's result is its recipe's). */
  function outerRefs(ref: string, item: string | null): string[] {
    const r = parseRef(ref);
    if (r?.kind !== 'step') return [ref];
    const u = inner.get(r.step);
    if (u) {
      const name = r.output ?? (u.results.size === 1 ? [...u.results.keys()][0] : null);
      return name !== null ? (u.results.get(name) ?? [ref]) : [ref];
    }
    if (item !== null && groupOf(r.step) !== null) return [`$step.${instId(r.step, item)}${r.output !== null ? `.${r.output}` : ''}`];
    return [ref];
  }
  /** A step named by a choose's `from`, a `when` or a retry's `until`, with the item in force. */
  const stepName = (id: string, item: string | null) => (item !== null && groupOf(id) !== null ? instId(id, item) : id);
  /** A prompt with the item written in (a copy pinned per written-out step), else the prompt as it is. */
  const itemPrompt = (file: string, id: string, item: string): string => {
    const text = prompts.get(file);
    if (text === undefined || !placeholders(text).includes('item')) return file;
    const copy = `prompts/each/${id}/${baseOf(file)}`;
    out.prompts.set(copy, text.replace(ITEM_PLACEHOLDER_RE, item));
    return copy;
  };
  /** A value of a `with` or a retry's `set` with the item in force. */
  const itemValue = (v: unknown, id: string, item: string | null): unknown => {
    if (item === null) return v;
    if (v === ITEM_REF) return item;
    if (isRecord(v) && Object.keys(v).length === 1 && typeof v.text === 'string') return { text: itemPrompt(v.text, id, item) };
    return v;
  };
  /** An outer step's body written out with the item in force. */
  const outerBody = <B extends StepBody>(b: B, id: string, item: string | null): B => {
    const c = copyBody(b);
    for (const [port, refs] of Object.entries(c.needs)) c.needs[port] = refs.flatMap((ref) => outerRefs(ref, item));
    for (const [k, v] of Object.entries(c.with)) c.with[k] = itemValue(v, id, item);
    if (c.retry) {
      if (c.retry.until !== null) c.retry.until = stepName(c.retry.until, item);
      if (c.retry.set) for (const [k, v] of Object.entries(c.retry.set)) c.retry.set[k] = itemValue(v, id, item);
    }
    if (c.kind === 'agent' && c.instructions !== null && item !== null) c.instructions = itemPrompt(c.instructions, id, item);
    if (c.kind === 'choose' && c.from !== null) {
      const dot = c.from.indexOf('.');
      const src = dot < 0 ? c.from : c.from.slice(0, dot);
      const u = inner.get(src);
      if (u) {
        // a pick among a use step's result: the one step output that result is
        const refs = dot < 0 ? (u.results.size === 1 ? [...u.results.values()][0] : []) : (u.results.get(c.from.slice(dot + 1)) ?? []);
        const r = refs.length === 1 ? parseRef(refs[0]) : null;
        if (r?.kind === 'step' && r.output !== null) c.from = `${r.step}.${r.output}`;
      } else c.from = `${stepName(src, item)}${dot < 0 ? '' : c.from.slice(dot)}`;
    }
    return c;
  };
  const outerStep = (s: RecipeStep, id: string, item: string | null): RecipeStep => {
    const when: When | null = byList.has(s.id) ? null : s.when && 'step' in s.when ? { step: stepName(s.when.step, item), outcome: s.when.outcome } : s.when && 'runs' in s.when ? { runs: stepName(s.when.runs, item), as: [...s.when.as] } : s.when;
    return { id, stage: s.stage, title: s.title, when, body: s.body ? outerBody(s.body, id, item) : null, variants: s.variants ? s.variants.map((v) => outerBody(v, id, item)) : null, ...passOut(s.skip, (ref) => outerRefs(ref, item)) };
  };

  // how many steps it writes out, before any is: with the items given, or (checked with no inputs) one item for each
  // list, so the exact count is held when a run is made with its items. Past MAX_EXPANDED_STEPS it is refused and
  // nothing is written out
  let count = 0;
  for (const s of written.steps) count += off.has(s.id) ? 0 : s.use ? (inner.get(s.id)?.steps.length ?? 0) : s.each === undefined ? 1 : standIn ? 1 : itemsOf(s.each).length;
  const many = tooManySteps(written, count, standIn ? 'one' : 'given');
  if (many) {
    problems.push(many);
    return out;
  }

  // the steps, in order: a group item by item, a use step as its recipe's steps
  const steps: RecipeStep[] = [];
  for (let i = 0; i < written.steps.length; i++) {
    const s = written.steps[i];
    if (off.has(s.id)) continue;
    if (s.use) {
      const u = inner.get(s.id);
      if (!u) continue;
      for (const x of u.steps) claim(x.id, s.id, `(of recipe ${s.use.recipe})`);
      steps.push(...u.steps);
      out.uses.set(s.id, u.steps.map((x) => x.id));
      continue;
    }
    if (s.each === undefined) {
      taken.add(s.id);
      steps.push(outerStep(s, s.id, null));
      continue;
    }
    // the group: the steps of this list that stand together here
    const list = s.each;
    const group: RecipeStep[] = [];
    for (; i < written.steps.length && written.steps[i].each === list; i++) if (!off.has(written.steps[i].id)) group.push(written.steps[i]);
    i--;
    for (const g of group) out.groups.set(g.id, []);
    for (const item of itemsOf(list)) {
      for (const g of group) {
        const id = instId(g.id, item);
        claim(id, g.id, `for the item ${item}`);
        out.groups.get(g.id)?.push({ item, id });
        steps.push(outerStep(g, id, item));
      }
    }
  }

  // the results: one per item where it comes from a group
  const results: RecipeResult[] = [];
  const names = new Set<string>();
  for (const w of written.results) {
    const from = w.refs.filter((ref) => {
      const x = parseRef(ref);
      return !(x?.kind === 'step' && off.has(x.step));
    });
    if (!from.length) continue;
    const r = from.length === w.refs.length ? w : { ...w, from: from[0], refs: from };
    const lists = [...new Set(r.refs.map((ref) => parseRef(ref)).flatMap((x) => (x?.kind === 'step' && groupOf(x.step) !== null ? [groupOf(x.step) ?? ''] : [])))];
    const per: Array<{ item: string | null; name: string }> = lists.length === 1 && !standIn ? itemsOf(lists[0]).map((item) => ({ item, name: `${r.name}-${item}` })) : [{ item: lists.length === 1 ? itemsOf(lists[0])[0] ?? null : null, name: r.name }];
    if (lists.length === 1) out.results.set(r.name, per.flatMap((x) => (x.item !== null ? [{ item: x.item, name: x.name }] : [])));
    for (const { item, name } of per) {
      const refs = r.refs.flatMap((ref) => outerRefs(ref, item));
      // the parts as the references are; from a use step's result, that result's own parts first, then the outer
      // result's (two with one suffix, or one part twice, are refused as any are)
      const fromUse = r.refs.length === 1 ? parseRef(r.refs[0]) : null;
      const u = fromUse?.kind === 'step' ? inner.get(fromUse.step) : undefined;
      const innerName = u && fromUse?.kind === 'step' ? (fromUse.output ?? (u.results.size === 1 ? [...u.results.keys()][0] : null)) : null;
      const parts = [...((u && innerName !== null ? u.parts.get(innerName) : undefined) ?? []), ...(r.parts ?? []).flatMap((x) => outerRefs(x.from, item).map((from) => ({ from, suffix: x.suffix })))];
      if (name.length > MAX_RESULT_NAME) problem('expanded-name-too-long', { field: `results.${r.name}` }, `result ${r.name} for the item ${item ?? ''} becomes ${name}, longer than the ${MAX_RESULT_NAME} characters a result's name may have`, 'shorten the result\'s name, or the item');
      else if (names.has(name) || written.results.some((x) => x.name === name && x !== w)) problem('expanded-id-taken', { field: `results.${r.name}` }, `result ${r.name} for the item ${item ?? ''} becomes ${name}, which is already the name of a result`, 'rename the result');
      names.add(name);
      if (lists.length === 1 && item === null) continue;
      results.push({ name, from: refs[0] ?? r.from, refs: refs.length ? refs : [...r.refs], ...(parts?.length ? { parts } : {}) });
    }
  }
  out.recipe = { ...written, steps, results };
  return out;
}

/**
 * A use step's recipe as steps of the outer one (`<use id>-<inner id>`), and its results' references written the same
 * way (a result none of whose references is written has none). `outer` writes a reference the use step binds (another
 * use step's result is that recipe's).
 */
function useSteps(u: RecipeStep, ur: UsedRecipe, out: Expansion, outer: (ref: string) => string[], problem: (code: string, where: RecipeProblem['where'], message: string, fix: string) => void): { steps: RecipeStep[]; results: Map<string, string[]>; parts: Map<string, ResultPart[]> } {
  const spec = u.use;
  const recipe = ur.recipe;
  const pre = (id: string) => `${u.id}-${id}`;
  const innerInputs = new Map(recipe.inputs.map((i) => [i.name, i] as const));
  const binding = (name: string): Binding => {
    const raw = spec ? own(spec.inputs, name) : undefined;
    const input = innerInputs.get(name);
    if (raw === undefined || !input) return { kind: 'none' };
    if (input.type === 'file') return { kind: 'refs', refs: (Array.isArray(raw) ? raw : [raw]).filter((x): x is string => typeof x === 'string').flatMap(outer) };
    const r = typeof raw === 'string' ? parseRef(raw) : null;
    return r?.kind === 'input' ? { kind: 'input', name: r.name } : { kind: 'literal', value: raw };
  };
  // what is never written: a group whose list is unbound, an evidence step nothing reads, then what only reads them
  const dropped = new Set<string>();
  const names = (ref: string, id: string) => {
    const r = parseRef(ref);
    return r?.kind === 'step' && r.step === id;
  };
  const readers = (id: string) => recipe.steps.some((s) => bodiesOf(s).some((b) => Object.values(b.needs).flat().some((ref) => names(ref, id)) || (b.from !== null && b.from.split('.')[0] === id)))
    || recipe.results.some((r) => r.refs.some((ref) => names(ref, id)));
  for (const s of recipe.steps) {
    if (s.each !== undefined) dropped.add(s.id);
    else if (bodiesOf(s).length && bodiesOf(s).every((b) => b.kind === 'tool' && b.type !== null && stepType(b.type)?.evidence === true) && !readers(s.id)) dropped.add(s.id);
  }
  const prompts = ur.folder.prompts;
  /** An inner prompt pinned under the use step, its placeholders written to the outer input or the literal, a line of one not given left out. */
  const promptOf = (file: string): string => {
    const copy = `prompts/use/${u.id}/${baseOf(file)}`;
    const text = prompts.get(file);
    if (text === undefined || out.prompts.has(copy)) return copy;
    const absent = (name: string) => innerInputs.has(name) && binding(name).kind === 'none';
    const kept = text.split('\n').filter((l) => ![...l.matchAll(PLACEHOLDER_RE)].some((m) => absent(m[1]))).join('\n');
    out.prompts.set(copy, kept.replace(PLACEHOLDER_RE, (m: string, name: string) => {
      if (!innerInputs.has(name)) return m;
      const b = binding(name);
      return b.kind === 'input' ? `{{${b.name}}}` : b.kind === 'literal' ? String(b.value) : '';
    }));
    return copy;
  };
  /** A value of a `with` or a retry's `set`: an inner input written to what it is bound to (undefined: not given). */
  const valueOf = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const r = parseRef(v);
      if (r?.kind === 'input') {
        const b = binding(r.name);
        return b.kind === 'input' ? `$input.${b.name}` : b.kind === 'literal' ? structuredClone(b.value) : undefined;
      }
    }
    if (isRecord(v) && Object.keys(v).length === 1 && typeof v.text === 'string') return { text: promptOf(v.text) };
    return v;
  };
  /** A body written out; null when a required port is left with nothing to read (the step could never run). */
  const bodyOut = <B extends StepBody>(b: B): B | null => {
    const c = copyBody(b);
    for (const [port, refs] of Object.entries(c.needs)) {
      const now = refs.flatMap((ref) => {
        const r = parseRef(ref);
        if (r?.kind === 'input') {
          const bd = binding(r.name);
          return bd.kind === 'refs' ? bd.refs : [];
        }
        if (r?.kind === 'step') return dropped.has(r.step) ? [] : [`$step.${pre(r.step)}${r.output !== null ? `.${r.output}` : ''}`];
        return [ref];
      });
      if (now.length) c.needs[port] = now;
      else {
        delete c.needs[port];
        // agent work must have a port unless every reference bound to it is an optional input (check.mts portRequired);
        // so must a service step, whose operation is not read here
        const optionalOnly = refs.every((ref) => {
          const r = parseRef(ref);
          return r?.kind === 'input' && innerInputs.get(r.name)?.optional === true;
        });
        if (portRequired(b, port) || ((b.kind === 'agent' || b.kind === 'service') && !optionalOnly)) return null;
      }
    }
    for (const [k, v] of Object.entries(c.with)) {
      const x = valueOf(v);
      if (x === undefined) delete c.with[k];
      else c.with[k] = x;
    }
    if (c.retry) {
      if (c.retry.set) for (const [k, v] of Object.entries(c.retry.set)) c.retry.set[k] = valueOf(v) ?? null;
      if (c.retry.until !== null) c.retry.until = dropped.has(c.retry.until) ? null : pre(c.retry.until);
      if (c.retry.until === null && c.retry.on === null) c.retry = null;
    }
    if (c.kind === 'agent' && c.instructions !== null) c.instructions = promptOf(c.instructions);
    for (const o of c.outputs ?? []) {
      for (const [fact, p] of Object.entries(o.promises)) {
        if (!isRecord(p) || typeof p.input !== 'string') continue;
        const bd = binding(p.input);
        const value = bd.kind === 'literal' ? bd.value : undefined;
        if (bd.kind === 'input') o.promises[fact] = { input: bd.name };
        else if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) o.promises[fact] = value;
        else delete o.promises[fact];
      }
    }
    if (c.kind === 'choose' && c.from !== null) {
      const src = c.from.split('.')[0];
      if (dropped.has(src)) return null;
      c.from = pre(c.from);
    }
    return c;
  };
  const steps: RecipeStep[] = [];
  for (const s of recipe.steps) {
    if (dropped.has(s.id)) continue;
    // a `when` on an inner input is decided here, or names the outer input it is bound to
    let when: When | null = s.when;
    if (when && 'step' in when) {
      if (dropped.has(when.step)) {
        dropped.add(s.id);
        continue;
      }
      when = { step: pre(when.step), outcome: when.outcome };
    } else if (when && 'runs' in when) {
      // a step dropped before it runs no variant: the condition can never hold
      if (dropped.has(when.runs)) {
        dropped.add(s.id);
        continue;
      }
      when = { runs: pre(when.runs), as: [...when.as] };
    } else if (when) {
      const b = binding(when.input);
      if (b.kind === 'input') when = 'given' in when ? { input: b.name, given: when.given } : { input: b.name, is: when.is };
      else {
        const holds = 'given' in when ? (b.kind !== 'none') === when.given : b.kind === 'literal' && JSON.stringify(b.value) === JSON.stringify(when.is);
        if (!holds) {
          dropped.add(s.id);
          continue;
        }
        when = null;
      }
    }
    const body = s.body ? bodyOut(s.body) : null;
    const variants = s.variants ? s.variants.map((v) => ({ v, out: bodyOut(v) })) : null;
    if ((s.body && !body) || (variants && variants.every((x) => x.out === null))) {
      dropped.add(s.id);
      continue;
    }
    const cannot = variants?.find((x) => x.out === null);
    if (cannot) problem('use-input-unbound', { step: u.id, field: 'inputs' }, `step ${s.id} of recipe ${recipe.id} needs a file in its variant ${cannot.v.id} that only inputs this use step leaves unbound would give`, `bind those inputs of recipe ${recipe.id} in inputs`);
    const kept: Variant[] | null = variants ? variants.flatMap((x) => (x.out ? [{ ...x.out, id: x.v.id }] : [])) : null;
    // a pass-through written as the step's needs are: one that names nothing written (or several references) is left out
    const through = (ref: string): string[] => {
      const r = parseRef(ref);
      if (r?.kind === 'input') {
        const bd = binding(r.name);
        return bd.kind === 'refs' ? bd.refs : [];
      }
      return r?.kind === 'step' && !dropped.has(r.step) ? [`$step.${pre(r.step)}${r.output !== null ? `.${r.output}` : ''}`] : [];
    };
    steps.push({ id: pre(s.id), stage: u.stage, title: s.title, when, body, variants: kept, ...passOut(s.skip, through) });
  }
  const results = new Map<string, string[]>();
  const parts = new Map<string, ResultPart[]>();
  const written = (list: readonly string[]) => list.flatMap((ref) => {
    const x = parseRef(ref);
    return x?.kind === 'step' && !dropped.has(x.step) ? [`$step.${pre(x.step)}${x.output !== null ? `.${x.output}` : ''}`] : [];
  });
  for (const r of recipe.results) {
    const refs = written(r.refs);
    if (refs.length) results.set(r.name, refs);
    if (refs.length && r.parts) parts.set(r.name, r.parts.flatMap((x) => written([x.from]).map((from) => ({ from, suffix: x.suffix }))));
  }
  return { steps, results, parts };
}

/**
 * A step's `skip` written out: each pass-through's reference as `write` writes it, kept only where that is one
 * reference (a pass-through stands for one file); `{}` when none is left, so the step has no `skip`.
 */
function passOut(skip: Readonly<Record<string, string>> | undefined, write: (ref: string) => string[]): { skip?: Record<string, string> } {
  if (!skip) return {};
  const out: Record<string, string> = Object.create(null);
  for (const [k, ref] of Object.entries(skip)) {
    const refs = write(ref);
    if (refs.length === 1) out[k] = refs[0];
  }
  return Object.keys(out).length ? { skip: out } : {};
}

// ------------------------------------------------------------------------------------------------- writing it out

/** A recipe input as recipe.json writes it. */
function inputJson(i: RecipeInput): Record<string, unknown> {
  return {
    name: i.name, type: i.type, summary: i.summary, ...(i.optional ? { optional: true } : {}), ...(i.kind !== null ? { kind: i.kind } : {}), ...(i.values !== null ? { values: i.values } : {}),
    ...(i.of !== undefined ? { of: i.of } : {}), ...(i.multipleOf !== undefined && i.multipleOf !== null ? { multipleOf: i.multipleOf } : {}),
    ...(i.min !== undefined ? { min: i.min } : {}), ...(i.max !== undefined ? { max: i.max } : {}),
  };
}

/** A body as recipe.json writes it: only the fields it has. */
function bodyJson(b: StepBody): Record<string, unknown> {
  const labels = b.rail.labels ?? {};
  const railList = (names: string[]) => names.map((n) => (Object.hasOwn(labels, n) ? { option: n, label: labels[n] } : n));
  const rail = b.rail.basic.length || b.rail.advanced.length ? { rail: { ...(b.rail.basic.length ? { basic: railList(b.rail.basic) } : {}), ...(b.rail.advanced.length ? { advanced: railList(b.rail.advanced) } : {}) } } : {};
  const retry = b.retry ? { retry: { max: b.retry.max, ...(b.retry.until !== null ? { until: b.retry.until } : {}), ...(b.retry.on !== null ? { on: b.retry.on } : {}), ...(b.retry.set !== null ? { set: { ...b.retry.set } } : {}) } } : {};
  return {
    kind: b.kind,
    // a service step's operation reference is kept in `type`, and recipe.json writes it as `operation`
    ...(b.type !== null ? (b.kind === 'service' ? { operation: b.type } : { type: b.type }) : {}),
    ...(b.tool !== undefined ? { tool: b.tool } : {}),
    ...(b.instructions !== null ? { instructions: b.instructions } : {}),
    ...(b.outputs !== null ? { outputs: b.outputs.map((o) => ({ name: o.name, kind: o.kind, ...(o.list ? { list: true } : {}), ...(o.optional ? { optional: true } : {}), ...(Object.keys(o.promises).length ? { promises: { ...o.promises } } : {}) })) } : {}),
    ...(b.from !== null ? { from: b.from } : {}),
    ...(Object.keys(b.needs).length ? { needs: { ...b.needs } } : {}),
    ...(Object.keys(b.with).length ? { with: { ...b.with } } : {}),
    ...rail,
    ...(b.takes !== null ? { takes: b.takes } : {}),
    ...retry,
    ...(b.candidate ? { candidate: true } : {}),
  };
}

/** A plain recipe as recipe.json: what the checker parses back into the same recipe. */
export function recipeJson(recipe: Recipe): Record<string, unknown> {
  return {
    schema: 1, id: recipe.id, revision: recipe.revision, title: recipe.title, makes: { ...recipe.makes }, summary: recipe.summary, from: recipe.from,
    inputs: recipe.inputs.map(inputJson),
    steps: recipe.steps.map((s) => ({ id: s.id, stage: s.stage, title: s.title, ...(s.when ? { when: s.when } : {}), ...(s.variants ? { variants: s.variants.map((v) => ({ id: v.id, ...bodyJson(v) })) } : s.body ? bodyJson(s.body) : {}), ...(s.skip ? { skip: { ...s.skip } } : {}) })),
    results: recipe.results.map((r) => ({ name: r.name, from: r.refs.length === 1 ? r.refs[0] : r.refs, ...(r.parts ? { parts: r.parts.map((x) => (x.suffix === null ? x.from : { from: x.from, suffix: x.suffix })) } : {}) })),
    ...(recipe.stageTitles ? { stageTitles: { ...recipe.stageTitles } } : {}),
  };
}

/** A preset as written (its keys written ids), written out: a group step's key for each of its steps. */
export function presetOut(preset: Preset, groups: ReadonlyMap<string, readonly Instance[]>): Preset {
  const ids = (step: string) => groups.get(step)?.map((x) => x.id) ?? [step];
  const variants = bare<string>();
  for (const [step, v] of Object.entries(preset.variants)) for (const id of ids(step)) variants[id] = v;
  const set = bare<unknown>();
  for (const [key, v] of Object.entries(preset.set)) {
    const dot = key.indexOf('.');
    for (const id of dot > 0 ? ids(key.slice(0, dot)) : [key]) set[dot > 0 ? `${id}${key.slice(dot)}` : key] = v;
  }
  return { ...preset, variants, set };
}

/** The items of each list input a run is given (a list not given has none). */
export function itemsOf(recipe: Recipe, inputs: Readonly<Record<string, unknown>>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const i of recipe.inputs) {
    if (i.type !== 'list') continue;
    const v = own(inputs, i.name);
    out[i.name] = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  }
  return out;
}

/**
 * The files a run of a recipe pins, and the expansion they come from. A recipe with no group and no use step pins as it
 * always did: recipe.json, every prompt and the preset used. Any other pins the plain recipe (recipe.json, every prompt
 * it can read, the preset written out) and, beside it, the files as written under `written/` (recipe.json, prompts, the
 * preset used) and each used recipe's under `written/use/<use id>/` (recipe.json and prompts): "proven" compares the
 * written recipe's content, and the run's own hash covers everything pinned.
 */
export function runFiles(folder: RecipeFolder, written: Recipe, used: ReadonlyMap<string, UsedRecipe>, items: Readonly<Record<string, readonly string[]>>, preset: Preset | null): { files: Record<string, string>; expansion: Expansion } {
  const files: Record<string, string> = {};
  const own_ = folder.files ?? {};
  const asWritten = (name: string) => name === 'recipe.json' || name.startsWith('prompts/') || (preset !== null && name === `presets/${preset.name}.json`);
  if (!needsExpansion(written)) {
    for (const [k, v] of Object.entries(own_)) if (asWritten(k)) files[k] = v;
    const many = tooManySteps(written, written.steps.length);
    return { files, expansion: { recipe: written, prompts: new Map(folder.prompts), problems: many ? [many] : [], groups: new Map(), results: new Map(), uses: new Map() } };
  }
  const expansion = expandRecipe(written, folder.prompts, used, items);
  files['recipe.json'] = `${JSON.stringify(recipeJson(expansion.recipe), null, 2)}\n`;
  for (const [k, v] of expansion.prompts) files[k] = v;
  if (preset !== null) {
    const p = presetOut(preset, expansion.groups);
    files[`presets/${preset.name}.json`] = `${JSON.stringify({ name: p.name, summary: p.summary, variants: { ...p.variants }, set: { ...p.set } }, null, 2)}\n`;
  }
  for (const [k, v] of Object.entries(own_)) if (asWritten(k)) files[`written/${k}`] = v;
  for (const [id, ur] of used) for (const [k, v] of Object.entries(ur.folder.files ?? {})) if (k === 'recipe.json' || k.startsWith('prompts/')) files[`written/use/${id}/${k}`] = v;
  return { files, expansion };
}
