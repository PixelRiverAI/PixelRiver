// The bench's create screen, its logic (createLogic): what ./bench-create.page.mjs works out with no page, as pure
// functions tested in Node. It ships into the Home page as source text beside it; bench-create-logic.page.d.mts declares
// its types.

/**
 * What the create screen works out with no page: a draft read back from the store, the stages a run can start at, the
 * strip's chips, when Make can send and what it sends, the frame of what will be made, the fields the stage holds.
 */
export const createLogic = function createLogic(L) {
  'use strict';
  const str = (v) => (typeof v === 'string' ? v : '');
  const rec = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
  const strMap = (v) => {
    const o = rec(v);
    const out = {};
    if (o) for (const k of Object.keys(o)) if (typeof o[k] === 'string') out[k] = o[k];
    return out;
  };
  const broughtOf = (v) => {
    const o = rec(v);
    return o && str(o.word) ? { word: o.word, src: typeof o.src === 'string' ? o.src : null, words: str(o.words), kind: ['mesh', 'audio', 'file'].includes(o.kind) ? o.kind : 'image', name: str(o.name) } : null;
  };
  /** The most references a request carries (the store's MAX_REFS). */
  const MOST_REFS = 12;
  /** A draft with nothing in it yet, for a recipe and preset. */
  const freshDraft = (recipe, preset) => ({ recipe: recipe || null, preset: preset || null, start: null, skip: [], stop: null, inputs: {}, name: '', note: '', bring: {}, refs: [], like: null, from: null, dropped: [], takes: null });
  /** A draft as the store gives it back: whatever does not read is left out (a draft that does not read at all: a fresh one). */
  function readDraft(raw) {
    const o = rec(raw);
    if (!o) return freshDraft(null, null);
    const bring = {};
    const b = rec(o.bring);
    if (b) for (const k of Object.keys(b)) {
      const x = broughtOf(b[k]);
      if (x) bring[k] = x;
    }
    const lk = rec(o.like);
    const f = rec(o.from);
    const from = f && rec(f.fields) && str(f.thing) ? {
      fields: strMap(f.fields), name: str(f.name), thing: f.thing, tag: str(f.tag),
      kept: (Array.isArray(f.kept) ? f.kept : []).map(rec).filter((k) => k && str(k.key)).map((k) => ({ key: k.key, label: str(k.label), value: str(k.value) })),
      goes: (Array.isArray(f.goes) ? f.goes : []).map(rec).filter((g) => g && str(g.path)).map((g) => ({ result: str(g.result), path: g.path, replaces: g.replaces === true })),
    } : null;
    return {
      recipe: str(o.recipe) || null, preset: str(o.preset) || null, start: str(o.start) || null,
      skip: (Array.isArray(o.skip) ? o.skip : []).filter((x) => typeof x === 'string' && x !== ''), stop: str(o.stop) || null, inputs: strMap(o.inputs), name: str(o.name), note: str(o.note), bring,
      refs: (Array.isArray(o.refs) ? o.refs : []).map(broughtOf).filter((x) => x !== null).slice(0, MOST_REFS),
      like: lk && str(lk.word) ? { word: lk.word, name: str(lk.name), src: typeof lk.src === 'string' ? lk.src : null } : null,
      from, dropped: (Array.isArray(o.dropped) ? o.dropped : []).filter((x) => typeof x === 'string'),
      takes: typeof o.takes === 'number' && Number.isInteger(o.takes) && o.takes >= 1 ? o.takes : null,
    };
  }
  /** A recipe id as a key of the draft book. */
  const ID_RE = /^[a-z][a-z0-9-]{0,63}$/;
  /**
   * The drafts as the store gives them back: one per recipe, and the recipe last open. A draft kept before there was one
   * per recipe is read as its recipe's; whatever does not read is left out.
   */
  function readBook(raw) {
    const o = rec(raw);
    const drafts = {};
    if (o && !rec(o.drafts)) {
      const d = readDraft(o);
      return d.recipe && ID_RE.test(d.recipe) ? { last: d.recipe, drafts: { [d.recipe]: d } } : { last: null, drafts };
    }
    const kept = o ? rec(o.drafts) : null;
    if (kept) for (const k of Object.keys(kept)) {
      const d = readDraft(kept[k]);
      if (ID_RE.test(k) && d.recipe === k) drafts[k] = d;
    }
    return { last: o && str(o.last) && Object.hasOwn(drafts, o.last) ? o.last : null, drafts };
  }
  /** A recipe's draft in the book, else a fresh one for it. */
  const draftIn = (book, recipe) => (recipe && Object.hasOwn(book.drafts, recipe) ? book.drafts[recipe] : freshDraft(recipe, null));
  /** The book with a draft kept as its recipe's (and that recipe the last open); a draft of no recipe keeps none. */
  const keepIn = (book, d) => (d.recipe && ID_RE.test(d.recipe) ? { last: d.recipe, drafts: { ...book.drafts, [d.recipe]: d } } : { last: null, drafts: book.drafts });
  /** The book with a recipe's draft taken out (its request sent). */
  function dropFrom(book, recipe) {
    const drafts = { ...book.drafts };
    delete drafts[recipe];
    return { last: book.last === recipe ? null : book.last, drafts };
  }
  /** The words a stage's chip may not take: the bar's own (Make, Result). */
  const BAR_WORDS = ['make', 'result', 'new'];
  /**
   * The recipe's stages in order, each with the step a run starting there starts at (its first), whether it can, what it
   * asks; its steps, whether a run can skip it (every step of it can; `skipWhy` the first that cannot's reason) and stop
   * at it (at its last step); `alone`: a pick the run makes without asking (its source makes one take). A stage named as
   * one of the bar's words is named by its first step's title (its first clause).
   */
  function stagesOf(steps, titles) {
    const out = [];
    for (const s of steps) {
      const g = out.find((x) => x.stage === s.stage);
      if (g) {
        g.steps.push(s.id);
        if (g.canSkip && !s.canSkip) {
          g.canSkip = false;
          g.skipWhy = str(s.skipWhy) || 'A run cannot skip it';
        }
        g.canStop = Boolean(s.canStop);
        g.alone = g.alone && s.alone === true;
        continue;
      }
      const name = L.stageName(s.stage, titles);
      const own = str(s.title).split(':')[0].trim();
      out.push({
        stage: s.stage, title: BAR_WORDS.indexOf(name.trim().toLowerCase()) >= 0 && own ? own : name, step: s.id, canStart: Boolean(s.canStart), why: s.canStart ? null : str(s.why) || 'A run cannot start here', asks: (s.asks || []).slice(),
        steps: [s.id], canSkip: Boolean(s.canSkip), skipWhy: s.canSkip ? null : str(s.skipWhy) || 'A run cannot skip it', canStop: Boolean(s.canStop), alone: s.alone === true,
      });
    }
    return out;
  }
  /** The pick stage the run passes without asking: its source makes one take as the way runs it, or the owner asked for one take. */
  function ruledPick(stages, oneTaken) {
    const g = stages.find((x) => x.alone);
    return g ? g.stage : oneTaken || null;
  }
  /**
   * Whether the way matters to a run starting where the draft starts: some step the run runs (at the start or after) is
   * made differently by two ways (its kind, tool, service or options). One way alone is no choice.
   */
  function wayMatters(stages, draft, presets) {
    if (presets.length < 2) return false;
    const p = plan(stages, draft);
    const runs = new Set(stages.slice(p.at).flatMap((g) => g.steps));
    const face = (pr, id) => {
      for (const g of pr.stages) for (const s of g.steps) if (s.id === id) return JSON.stringify([s.kind, s.type, s.service, s.off, s.options]);
      return null;
    };
    return [...runs].some((id) => presets.some((pr) => face(pr, id) !== face(presets[0], id)));
  }
  /** A size as typed ("32", "40x24", "16 × 16"): its width and height, or null where it does not read. */
  function sizeRead(text) {
    const m = /^\s*(\d{1,4})(?:\s*[x×]\s*(\d{1,4}))?\s*$/i.exec(str(text));
    const w = m ? Number(m[1]) : 0;
    const hh = m && m[2] ? Number(m[2]) : w;
    return w > 0 && hh > 0 ? { w, h: hh } : null;
  }
  /** The first size input typed that does not read as one, or is larger than its input's `max` (its name, and what reads), or null. */
  function sizeProblem(inputs, values) {
    for (const i of (Array.isArray(inputs) ? inputs : []).map(rec)) {
      if (!i || i.type !== 'size' || !str(i.name)) continue;
      const typed = str(values[i.name]).trim();
      const got = typed ? sizeRead(typed) : null;
      if (typed && !got) return { field: i.name, words: 'W×H, e.g. 32x32' };
      const most = sizeRead(typeof i.max === 'number' ? String(i.max) : str(i.max));
      if (got && most && (got.w > most.w || got.h > most.h)) return { field: i.name, words: 'At most ' + most.w + '×' + most.h };
    }
    return null;
  }
  /**
   * A fit's badge: what the clean will do with what is brought, from the server's answer (the clean's own read). Placed
   * as it is: a tick; fitted or resampled: amber with its sizes; refused: red with its reason. `sized`: false while the
   * size it is made at is not chosen.
   */
  function fitFace(f, sized = true) {
    if (!f || f === 'pending') return { tone: 'wait', words: 'Measuring', long: null };
    const long = str(f.long) || null;
    if (!f.ok) return { tone: 'miss', words: L.cap(str(f.miss) || 'does not fit'), long };
    if (!sized) return { tone: 'wait', words: 'Size?', long: 'Choose its size' };
    const art = str(f.art) || f.measured;
    if (f.how === 'fitted' || f.how === 'resampled') return { tone: 'warn', words: art + ' → ' + (str(f.to) || f.becomes || '?'), long };
    if (f.how === 'placed' && f.becomes) return { tone: 'ok', words: art + ' on ' + f.becomes, long };
    return { tone: 'ok', words: f.becomes && f.becomes !== f.measured ? f.measured + ' → ' + f.becomes : f.measured, long };
  }
  /** The whole-number scales two pictures are drawn at side by side. */
  const SCALES = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32];
  /**
   * The one scale two pictures (`a` and `b`, in their own pixels) are drawn at side by side in a room (`gap` between
   * them), so their sizes compare truthfully: the largest whole scale that fits, else the fraction that does.
   */
  function pairScale(a, b, roomW, roomH, gap) {
    const most = Math.min((roomW - gap) / (a.w + b.w), roomH / Math.max(a.h, b.h));
    if (!(most > 0)) return 0;
    if (most < 1) return Math.max(0.01, Math.floor(most * 1000) / 1000);
    let k = 1;
    for (const s of SCALES) if (s <= most) k = s;
    return k;
  }
  /**
   * A picture brought as it is compared with what it becomes: in its art pixels where the clean read one larger than
   * a pixel (`cell`, the fit answer's), so one of them is drawn as large as one pixel of the frame; else in its own
   * pixels. `art` says which.
   */
  function artSide(own, cell) {
    const c = typeof cell === 'number' && Number.isFinite(cell) && cell > 1 ? cell : 0;
    return c ? { w: own.w / c, h: own.h / c, art: true } : { w: own.w, h: own.h, art: false };
  }
  /** A thing's name as shown: as written, its first letter raised where the name is its brief's words. */
  function nameShown(name, brief) {
    const n = str(name).trim();
    const b = str(brief).trim().toLowerCase();
    return n && b && b.startsWith(n.toLowerCase()) ? L.cap(n) : n;
  }
  /** The stage a run starts at: the one chosen while a run can start there, else the first. */
  const startStage = (stages, start) => stages.find((g) => g.stage === start && g.canStart) || stages[0] || null;
  /**
   * The start, the stop and the skips as they agree: the start a stage a run can start at (else the first); the stop a
   * stage at or after it that a run can stop at, not the last (else none); the skips the stages a run can skip after the
   * start and before the stop, in order. What does not agree is left out.
   */
  function plan(stages, draft) {
    const at = Math.max(0, stages.indexOf(startStage(stages, draft.start)));
    const s = stages.findIndex((g) => g.stage === draft.stop);
    const stop = s >= at && s < stages.length - 1 && stages[s].canStop ? s : -1;
    const want = draft.skip || [];
    const skip = stages.filter((g, i) => i > at && (stop < 0 || i < stop) && g.canSkip && want.indexOf(g.stage) >= 0).map((g) => g.stage);
    return { at, stop, skip };
  }
  /**
   * A stage's choice made (`start`, `skip`, `stop`): the draft's start, skips and stop after it, agreeing (a start or stop
   * moved past a skip clears it; a start past the stop clears the stop). The same choice again undoes it: the start back
   * to the first stage, the skip taken out, the stop gone.
   */
  function arrange(stages, draft, stage, k) {
    const i = stages.findIndex((g) => g.stage === stage);
    const p = plan(stages, draft);
    let start = p.at > 0 ? stages[p.at].stage : null;
    let stop = p.stop >= 0 ? stages[p.stop].stage : null;
    let skip = p.skip.slice();
    if (i >= 0 && k === 'start') start = i === p.at || i === 0 ? null : stage;
    else if (i >= 0 && k === 'skip') skip = skip.indexOf(stage) >= 0 ? skip.filter((x) => x !== stage) : [...skip, stage];
    else if (i >= 0 && k === 'stop') stop = i === p.stop ? null : stage;
    const q = plan(stages, { start, skip, stop });
    return { start: q.at > 0 ? stages[q.at].stage : null, skip: q.skip, stop: q.stop >= 0 ? stages[q.stop].stage : null };
  }
  /**
   * The strip: each stage, whether it takes the start, before the start, the start, skipped, the stop, after the stop,
   * and the choices its menu offers in order (Start here, Skip, Stop here), each whether it can be made (`why` not) and
   * whether it is the one made on the stage (made again, it is undone).
   */
  function chips(stages, draft) {
    const p = plan(stages, draft);
    const last = stages.length - 1;
    return stages.map((g, i) => {
      const skipped = p.skip.indexOf(g.stage) >= 0;
      const choices = [];
      if (i !== 0 || p.at !== 0) choices.push({ id: 'start', can: g.canStart, why: g.canStart ? null : g.why, on: i === p.at });
      if (i > p.at && (p.stop < 0 || i < p.stop)) choices.push({ id: 'skip', can: g.canSkip, why: g.canSkip ? null : g.skipWhy, on: skipped });
      if (i >= p.at && i < last) choices.push({ id: 'stop', can: g.canStop, why: g.canStop ? null : 'The run cannot stop here', on: i === p.stop });
      return { id: g.stage, title: g.title, can: g.canStart, why: g.why, before: i < p.at, start: i === p.at, skipped, stop: i === p.stop, after: p.stop >= 0 && i > p.stop, choices };
    });
  }
  /** What a run leaves out: the stages it skips, the one it stops at (none: it goes to the end), the checks it skips (titles). */
  function leftOut(stages, draft) {
    const p = plan(stages, draft);
    const skipped = stages.filter((g) => p.skip.indexOf(g.stage) >= 0);
    return {
      skips: skipped.map((g) => ({ stage: g.stage, title: g.title })), stop: p.stop >= 0 ? { stage: stages[p.stop].stage, title: stages[p.stop].title } : null,
      unchecked: skipped.filter((g) => /check/i.test(g.stage)).map((g) => g.title),
    };
  }
  /** What a fit is kept by: the step, the input, what is brought, and the inputs typed (the size the step makes reads them). */
  const fitKey = (step, input, word, inputs) => JSON.stringify([step, input, word, inputs]);
  /**
   * Whether Make can send: a recipe, every size typed reading as one (the recipe's `inputs`), and every file the stage it
   * starts at reads that is not optional brought and fitting.
   */
  function makeState(stage, draft, fits, inputs = []) {
    if (!draft.recipe || !stage) return { on: false, why: 'Choose what to make' };
    if (sizeProblem(inputs, draft.inputs)) return { on: false, why: 'Fix the size' };
    for (const a of stage.asks) {
      const b = draft.bring[a.input] || null;
      if (!b) {
        if (a.optional) continue;
        return { on: false, why: 'Bring ' + a.label.toLowerCase() };
      }
      const f = fits[fitKey(stage.step, a.input, b.word, draft.inputs)];
      if (!f || f === 'pending') return { on: false, why: 'Checking ' + a.label.toLowerCase() };
      if (!f.ok) return { on: false, why: f.miss ? L.cap(f.miss) : a.label + ' does not fit' };
    }
    return { on: true, why: null };
  }
  /**
   * Hide only inherited options a new method cannot use. Switching back restores them unless the owner
   * explicitly dropped them. Once sent, only the saved request can say which options it kept.
   */
  function forMethod(draft, preset, saved) {
    const from = draft.from;
    if (!from?.kept.length) return draft;
    if (saved) return { ...draft, from: { ...from, kept: from.kept.filter(k => saved[k.key] === k.value) } };
    const f = from.fields;
    if (!preset || draft.preset !== preset.name || f.preset === preset.name || !(f.run || f.of)) return draft;
    const excluded = (key) => preset.excludedOptions?.includes(key);
    // A whole run inherits options at the server. A fork carries them as fields. Leave explicit settings to validation.
    const dropped = [...draft.dropped];
    for (const k of from.kept) {
      const field = 'set.' + k.key;
      const inherited = f.run ? !Object.hasOwn(f, field) : f[field] === k.value;
      if (inherited && !dropped.includes(k.key) && excluded(k.key)) dropped.push(k.key);
    }
    return { ...draft, dropped };
  }
  /**
   * The run request Make sends: the recipe, its preset, the inputs typed, its name and note; from a thing's run, that
   * run's own fields and the options dropped; starting at a later stage, the step (`entry`) and what is brought for
   * each input it reads (`bring`); the references and the look to match.
   */
  function requestFields(draft, stages, takes = null) {
    const f = { ...(draft.from ? draft.from.fields : {}), action: 'workshop-request', kind: 'run', recipe: draft.recipe || '' };
    if (draft.preset) {
      // A part-way source carries its chosen variants in the form. A new preset chooses its own.
      if (f.of && draft.preset !== f.preset) for (const k of Object.keys(f)) if (k.startsWith('variant.')) delete f[k];
      f.preset = draft.preset;
    }
    // fewer takes than the recipe's number, asked of the step that makes them
    if (takes && draft.takes && draft.takes < takes.most) f['set.' + takes.step + '.takes'] = String(draft.takes);
    for (const k of Object.keys(draft.inputs)) {
      const v = draft.inputs[k].trim();
      // Omitting an input on a rerun would restore its previous value.
      if (v || f.run) f['input.' + k] = v;
    }
    const name = draft.name.trim() || (draft.from ? draft.from.name : '');
    if (name) f.name = name;
    if (draft.note.trim()) f.note = draft.note.trim();
    for (const k of draft.dropped) f['set.' + k] = '';
    const stage = startStage(stages, draft.start);
    if (stage && stages[0] && stage !== stages[0]) {
      f.entry = stage.step;
      const bring = {};
      for (const a of stage.asks) if (draft.bring[a.input]) bring[a.input] = draft.bring[a.input].word;
      if (Object.keys(bring).length) f.bring = JSON.stringify(bring);
    }
    // the owner's skips (each skipped stage's steps) and the step the run stops at (the stop's last)
    const p = plan(stages, draft);
    const skip = stages.filter((g) => p.skip.indexOf(g.stage) >= 0).flatMap((g) => g.steps);
    if (skip.length) f.skip = JSON.stringify(skip);
    if (p.stop >= 0) f.stop = stages[p.stop].steps[stages[p.stop].steps.length - 1];
    if (draft.refs.length) f.refs = JSON.stringify(draft.refs.map((r) => r.word));
    if (draft.like) f.like = draft.like.word;
    return f;
  }
  const pickValue = (p) => (rec(p) ? str(String(p.value)) : typeof p === 'number' || typeof p === 'string' ? String(p) : '');
  /**
   * What will be made, from the recipe's inputs and what is typed: pixels at the size its size input holds; a model at
   * the height its height in metres holds; else a plain box. Until one is typed the frame is a guess at its first quick
   * value (`guess`), drawn faint and said as one.
   */
  function frameOf(inputs, values) {
    const xs = (Array.isArray(inputs) ? inputs : []).map(rec).filter((i) => i && str(i.name));
    const first = (i) => (Array.isArray(i.picks) && i.picks.length ? pickValue(i.picks[0]) : '');
    const size = xs.find((i) => i.type === 'size');
    if (size) {
      // a size typed that does not read is a guess at the first quick value, as nothing typed is
      const typed = sizeRead(str(values[size.name]));
      const got = typed || sizeRead(first(size));
      return got ? { kind: 'pixels', w: got.w, h: got.h, guess: !typed } : { kind: 'box' };
    }
    const tall = xs.find((i) => i.type === 'number' && i.unit === 'm');
    if (tall) {
      const typed = str(values[tall.name]).trim();
      const v = Number(typed || first(tall));
      return v > 0 && Number.isFinite(v) ? { kind: 'ground', height: v, unit: 'm', guess: !typed } : { kind: 'ground', height: 1, unit: 'm', guess: true };
    }
    return { kind: 'box' };
  }
  /** The fields the stage holds when a run starts at the first stage: the brief, then the subject's other words it must have. */
  function stageFields(model) {
    const g = model.groups.find((x) => x.id === 'subject');
    return g ? g.fields.filter((f) => f.control === 'brief' || (f.control === 'text' && f.required)) : [];
  }
  /**
   * How many things the Context tab lists: what is brought for the stage it starts at, the references, the look, what is
   * kept, and what is left out (each skip, the stop).
   */
  function contextCount(draft, stages) {
    const stage = startStage(stages, draft.start);
    const asks = stage && stage !== stages[0] ? stage.asks.filter((a) => draft.bring[a.input]).length : 0;
    const kept = draft.from ? draft.from.kept.filter((k) => draft.dropped.indexOf(k.key) < 0).length : 0;
    const out = leftOut(stages, draft);
    return asks + draft.refs.length + (draft.like ? 1 : 0) + kept + out.skips.length + (out.stop ? 1 : 0);
  }
  const GLYPHS = { sprite: 'image', 'animated-sprite': 'film', 'object-3d': 'cube', 'character-3d': 'person', 'animal-3d': 'paw', 'ui-art': 'grid', custom: 'wand' };
  /** The frame glyph of each shipped recipe. Others use a plain box. */
  const glyphOf = (r) => (Object.hasOwn(GLYPHS, r.id) ? GLYPHS[r.id] : 'box');
  /** A way's words on its row: its summary's first clause, as a sentence; null where the preset says nothing of itself. */
  function wayWords(p) {
    const first = str(p.summary).split(/[:;]/)[0].trim();
    return first ? L.cap(first) : null;
  }
  /**
   * How many takes a run can ask of the stage it starts at (the preset's stages): the first step of that stage whose
   * `takes` option holds the recipe's number (2 or more) as `most`; null where it makes no choice of takes.
   */
  function takesAt(shelfStages, stage) {
    const g = shelfStages.find((x) => x.stage === stage);
    for (const s of g ? g.steps : []) {
      const o = s.options.find((x) => x.option === 'takes');
      const n = o ? Number(o.value) : NaN;
      if (Number.isInteger(n) && n >= 2) return { step: s.id, most: n };
    }
    return null;
  }
  /** The stage that picks among takes (its steps all choose), which a run of one take passes without asking; null for none. */
  function pickStage(shelfStages) {
    const g = shelfStages.find((x) => x.steps.length > 0 && x.steps.every((s) => s.kind === 'choose'));
    return g ? g.stage : null;
  }
  /**
   * A way's name and its quiet second line: its preset's short title over its summary's first clause where it has a
   * title, else that clause as its name (and no line: the row names its services).
   */
  function wayFace(p) {
    const title = p.title ? p.title.trim() : '';
    const clause = wayWords(p);
    return title ? { name: title, line: clause } : { name: clause, line: null };
  }
  return { MOST_REFS, readDraft, freshDraft, readBook, draftIn, keepIn, dropFrom, ruledPick, wayMatters, sizeRead, sizeProblem, fitFace, pairScale, artSide, nameShown, stagesOf, startStage, plan, arrange, chips, leftOut, fitKey, makeState, forMethod, requestFields, frameOf, stageFields, contextCount, glyphOf, wayWords, wayFace, takesAt, pickStage };
};
