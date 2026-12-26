// The Workshop in the Home page, the server half: what its pages (./workshop.page.mjs and the modules beside it) read and
// send. Home (./home-page.mts) answers seven GET routes with it, read-only, each `{ same: true }` when the page has that
// version already:
//   api/workshop?v=                 the Library: every thing made, what waits on the owner and on the agent
//   api/workshop-thing?id=&v=       one thing's history (its river)
//   api/workshop-dock?run=&v=       one run, opened in the dock
//   api/workshop-compare?id=&stage=&v=  one stage down a thing's runs
//   api/workshop-shelf?v=           the recipes shelf
//   api/workshop-runs?v=            every run of every thing, newest first, and the requests not carried out yet
//   api/workshop-text?n=&v=         a file a run made that is no picture (a script, a data file), shown as text: by the
//                                   number its take's data carries (recipe-home.mts textSrc), never by a path
//   api/workshop-entry?recipe=&preset=&v=  the steps of a recipe a run can start at, and what each asks to be brought
//   api/workshop-fits?recipe=&preset=&step=&input=&with=&input.<name>=&v=  whether a brought file or a take fits one
//                                   of those asks: what it measures, the size the step makes of it, what it misses
//   api/workshop-cost?<a workshop-request send's fields>&v=  what the run the create bench asks for can spend, as the
//                                   request would be priced and as `recipe check --dry-run` with its words reckons it
// The Library, a thing and the shelf also carry who approves the art (`approval`: the rule and the newest request to
// change it), for the top bar; a `workshop-request` of kind `approval` asks the agent to change it. A note (a request
// of kind `note`) travels separately in a thing or run's `notes` list.
// and eight checked POSTs of Home's own form: `workshop-cost` (a read-only quote too long for the URL),
// `workshop-request` (a run request: ./recipes/requests.mts writeRunRequest,
// held to the checks the commands make), `workshop-receipt` (check a previous send without writing),
// `workshop-withdraw` (its take-back until the agent says its run is running),
// `workshop-edit` (a note edited), `workshop-answer` (a choice on a brief), `workshop-art-reference` (pin or remove a
// game object's view as an art reference) and `workshop-bring` (a file the owner drops, kept
// under .pixelriver/drafts/brought for a run that starts part way).
// Another POST, `workshop-set-aside`, is the owner's own word on a result the agent approved: the page writes it as the
// approval page writes a verdict, held to the rule `recipe set-aside --by person` is (./recipes/choices.mts setAsideFit).
// The page never runs or spends anything: a request asks the agent, and grants no consent of its own. Its data comes
// from ./recipes/workshop-data.mts (which never names a path of this machine: a picture is an index of Home's `f/<n>`
// route, from the Workshop's range, recipe-home.mts addWorkshopFiles), joined to the requests the owner sent.
import { createHash, randomBytes } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { editArtReference } from './art-references.mts';
import type { ArtReferenceAnswer } from './art-references.mts';
import { listensFor } from './listening.mts';
import { dropWorkshop, workshopCompare, workshopDock, workshopLibrary, workshopShelf, workshopThing } from './recipes/workshop-data.mts';
import { workshopRunList } from './recipes/workshop-data.mts';
import type { WorkshopRequest } from './recipes/workshop-data.mts';
import { answerBriefRequest, editNoteRequest, parseRunRequestForm, requestReceipt, REQUESTS_LISTEN_KIND, requestsStamp, runRequestCost, runRequestViews, withdrawRunRequest, writeRunRequest } from './recipes/requests.mts';
import { approvalRuleNow, bringFit, broughtPath, entrySteps, noteMoment, notePicturePath, writeBrought } from './recipes/requests.mts';
import { readyStamp } from './recipes/variants.mts';
import type { BringFit } from './recipes/requests.mts';
import type { NotePicture, RunRequestView, ThingFinder } from './recipes/requests.mts';
import { loadRecipe, personalRecipesDir } from './recipes/recipe-file.mts';
import { pickWho, runNow, setAsideFit, unfoldedChoices, writeSetAside } from './recipes/choices.mts';
import type { SetAsideMisfit } from './recipes/choices.mts';
import { measureFacts } from './recipes/facts.mts';
import { RUN_ID_RE } from './recipes/run-events.mts';
import { measuredOf } from './recipes/workshop-data.mts';
import { dropScan, factWords, fileHashNow, pictureSrc } from './recipe-home.mts';
import { textOf } from './recipe-home.mts';
import { whyOf } from './review-take.mts';
import type { WsAnswer, WsCompareAnswer, WsDockAnswer, WsLibraryAnswer, WsRequestView, WsShelfAnswer, WsThingAnswer } from './workshop.page.mjs';
import type { WsApprovalRule, WsBringAnswer, WsCostAnswer, WsEntryAnswer, WsFitsAnswer, WsPrice } from './workshop.page.mjs';
import type { WsRunsAnswer } from './workshop.page.mjs';
import type { WsTextAnswer } from './workshop.page.mjs';

type Env = Readonly<Record<string, string | undefined>>;

/** The API names the Workshop answers. */
export const WORKSHOP_API = Object.freeze(['workshop', 'workshop-thing', 'workshop-dock', 'workshop-compare', 'workshop-shelf', 'workshop-runs', 'workshop-text', 'workshop-entry', 'workshop-fits', 'workshop-cost'] as const);
/** The sends it takes (Home's form field `action`). */
export const WORKSHOP_ACTIONS = Object.freeze(['workshop-cost', 'workshop-request', 'workshop-receipt', 'workshop-withdraw', 'workshop-edit', 'workshop-bring', 'workshop-answer', 'workshop-art-reference'] as const);

/** What the Workshop keeps for Home's life (ctx.state): the request views and their recipes' titles, read again when the request store changes. */
export type WorkshopHolder = { workshop?: { stamp: string; views: RunRequestView[]; titles: Map<string, string | null> } | null };

// Include this non-authorizing namespace in authenticated page data when the Home is prepared.
const origins = new WeakMap<WorkshopHolder, { root: string; epoch: string }>();
export function workshopOrigin(root: string, state: WorkshopHolder): string | null {
  let resolved: string;
  try { resolved = realpathSync.native(root); } catch { return null; }
  const previous = origins.get(state);
  if (previous) return previous.root === resolved ? previous.epoch : null;
  const epoch = randomBytes(16).toString('hex');
  origins.set(state, { root: resolved, epoch });
  return epoch;
}

const safe = <T, F>(f: () => T, fallback: F): T | F => {
  try {
    return f();
  } catch {
    return fallback;
  }
};

/** The requests the owner sent, as the pages show them (kept until the store changes). */
function requestViews(root: string, state: WorkshopHolder): RunRequestView[] {
  const stamp = safe(() => requestsStamp(root), '');
  const kept = state.workshop;
  if (kept && kept.stamp === stamp) return kept.views;
  const views = safe(() => runRequestViews(root), [] as RunRequestView[]);
  state.workshop = { stamp, views, titles: new Map() };
  return views;
}

/** A recipe's title as its recipe.json gives it (kept with the views), or null where it does not read or none is named; the person's recipes are found in `env`. */
function recipeTitle(root: string, id: string | null, state: WorkshopHolder, env: Env = process.env): string | null {
  if (id === null) return null;
  const titles = state.workshop?.titles ?? new Map<string, string | null>();
  if (!titles.has(id)) {
    const json: unknown = safe(() => loadRecipe(id, { root, personal: personalRecipesDir(env) })?.json, null);
    titles.set(id, typeof json === 'object' && json !== null && 'title' in json && typeof json.title === 'string' ? json.title : null);
  }
  return titles.get(id) ?? null;
}

/** A request as the Workshop's data takes it: the run it is about (the one it branches from) and the run it started. */
export const toWorkshopRequest = (v: RunRequestView): WorkshopRequest => ({ n: v.n, kind: v.kind, state: v.state, run: v.parentRun, step: v.step, started: v.run, recipe: v.recipe, name: v.name, at: v.sentAt, note: v.note });

/** A note's picture's address (served by index, as every Workshop picture), or null where it is not kept or not served. */
const notePictureSrc = (root: string, n: number, p: NotePicture | null | undefined) =>
  p ? safe(() => pictureSrc(root, { kind: 'kept', path: notePicturePath(n, p), hash: p.hash, bytes: p.bytes }), null) : null;

/**
 * A request as the page shows it: what it asks, its state, the owner's note, the agent's last words and every reply; a
 * note's stage, points and pictures; a start part way's files brought, references and look to match.
 */
const pageRequest = (root: string, v: RunRequestView, recipeTitle: string | null): WsRequestView => ({
  ...basePageRequest(v, recipeTitle),
  ...(v.objectScope ? { objectScope: { ...v.objectScope } } : {}),
  ...(v.artRefs ? { artRefs: v.artRefs } : {}),
  stage: v.stage, points: v.points.map((p) => ({ ...p, tags: [...p.tags] })), rev: v.rev, editedAt: v.editedAt, named: v.named, editable: v.editable,
  ...noteMoment(v),
  marked: notePictureSrc(root, v.n, v.pictures?.marked), clean: notePictureSrc(root, v.n, v.pictures?.clean),
  bring: v.bring ? { ...v.bring } : null, refs: [...v.refs], like: v.like,
});

/** Notes have their own list on the bench. */
const isNote = (v: RunRequestView) => v.kind === 'note';

/** A draft and its receipt expose the same figures, without the store's internal flags. */
const estimateView = (price: WsPrice): WsPrice => ({
  steps: price.steps.map((s) => ({ ...s })), balance: price.balance, ...(price.at !== undefined ? { at: price.at } : {}),
});

const basePageRequest = (v: RunRequestView, recipeTitle: string | null): WsRequestView => ({ n: v.n, kind: v.kind, state: v.state, since: v.since, sentAt: v.sentAt, recipe: v.recipe, recipeTitle, name: v.name, parentRun: v.parentRun, step: v.step, entry: v.entry, take: v.take ? { ...v.take } : null, preset: v.preset, set: { ...v.set }, variants: { ...v.variants }, inputs: { ...v.inputs }, note: v.note, said: v.said, thread: v.thread.map((m) => ({ ...m })), run: v.run, takeBack: v.takeBack, handed: v.handed, late: v.late === true, approval: v.approval ? { ...v.approval } : null, price: v.price ? estimateView(v.price) : null, out: v.out ? { ...v.out } : null, replaces: v.replaces ? [...v.replaces] : null, ...(v.skip ? { skip: [...v.skip] } : {}), ...(v.stop !== undefined ? { stop: v.stop } : {}) });

/** How long the top bar keeps a request to change who approves the art that the agent declined (as the Library keeps a declined request: its reason one press away). */
const DECLINED_SHOWN_MS = 3 * 86_400_000;

/**
 * Who approves the art, for the Workshop's top bar: the rule pixelriver/project.json holds now (`unreadable` when it does
 * not read: the agent has the detail, the page names none), and the newest request to change it while it is open or was
 * declined in the last three days (one done shows as the rule it set).
 */
function approvalBar(root: string, views: readonly RunRequestView[], toPage: (v: RunRequestView) => WsRequestView, now: Date, env: Readonly<Record<string, string | undefined>>): WsApprovalRule {
  const r = approvalRuleNow(root);
  const q = [...views].reverse().find((v) => v.kind === 'approval');
  const shown = q && (q.state === 'sent' || q.state === 'seen' || q.state === 'asked' || (q.state === 'declined' && now.getTime() - Date.parse(q.since) < DECLINED_SHOWN_MS));
  return { rule: { mode: r.mode, words: r.words, confirmed: r.confirmed, aspects: { ...r.aspects }, unreadable: r.problem !== null }, request: shown ? toPage(q) : null, requests: ruleRequests(views, toPage), picks: pickWho(root, env) };
}

/** The most requests to change who approves the art the sheet is sent (the newest; it shows a few and the rest behind Earlier). */
const RULE_REQUESTS_SHOWN = 12;
/** The requests to change who approves the art, newest first, none taken back: answered, they start no run, so only the sheet shows them. */
const ruleRequests = (views: readonly RunRequestView[], toPage: (v: RunRequestView) => WsRequestView) =>
  views.filter((v) => v.kind === 'approval' && v.state !== 'withdrawn').reverse().slice(0, RULE_REQUESTS_SHOWN).map(toPage);

const versionOf = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/** An answer with its version; `{ same: true }` when the page has it already. */
function answer<T extends object>(body: T, had: string | null, now: string): (T & { version: string; now: string }) | { same: true; now: string } {
  const version = versionOf(body);
  return had && had === version ? { same: true, now } : { ...body, version, now };
}

/** Read-only quote for both the query and a long form. Neither operation reserves a request. */
function quoteOf(root: string, fields: URLSearchParams, env: Env): WsCostAnswer | null {
  const methods = versionOf(readyStamp(root, env));
  const got = safe(() => runRequestCost(root, parseRunRequestForm(fields), env, true), null);
  if (!got) return null;
  return got.ok
    ? { cost: got.cost, methods, ...(got.offer && got.price ? { offer: got.offer, price: estimateView(got.price), needsSetup: got.needsSetup } : {}) }
    : { refused: got.words, ...(got.field ? { field: got.field } : {}) };
}

/**
 * The Workshop's GET routes (`undefined` for a name it does not answer): the Library, a thing, a run's dock, compare and
 * the shelf and the runs list, each with the requests about it and whether a session of the agent listens for requests now.
 */
export async function workshopApi(root: string | null, name: string, query: URLSearchParams, state: WorkshopHolder, { env = process.env, now = new Date() }: { env?: Env; now?: Date } = {}): Promise<WsAnswer | undefined> {
  if (!(WORKSHOP_API as readonly string[]).includes(name)) return undefined;
  const at = now.toISOString();
  if (!root) return { trouble: 'cannot-read', now: at };
  // a file's text: the number names it, the server's own record says which file (none from the page is trusted)
  if (name === 'workshop-text') {
    const n = query.get('n') ?? '';
    const text = /^[1-9]\d{0,8}$/.test(n) ? safe(() => textOf(root, Number(n)), null) : null;
    if (!text) return { none: true, now: at };
    const body: WsTextAnswer = { text };
    return answer(body, query.get('v'), at);
  }
  if (name === 'workshop-entry' || name === 'workshop-fits') return entryAnswer(root, name, query, env, at);
  if (name === 'workshop-cost') {
    // the fields as a send carries them (the query's `v` is the version the page has, never a field)
    const fields = new URLSearchParams([...query].filter(([k]) => k !== 'v'));
    const body = quoteOf(root, fields, env);
    return body ? answer(body, query.get('v'), at) : { none: true, now: at };
  }
  const all = requestViews(root, state);
  // Keep bench notes out of the general request list.
  const views = all.filter((v) => !isNote(v));
  const requests = views.map(toWorkshopRequest);
  const opts = { env, requests };
  const listening = safe(() => listensFor(root, REQUESTS_LISTEN_KIND, now), false);
  const had = query.get('v');
  const toPage = (v: RunRequestView) => pageRequest(root, v, recipeTitle(root, v.recipe, state, env));
  const about = (ns: readonly number[]) => views.filter((v) => ns.includes(v.n)).map(toPage);
  // the notes on any of these runs, or that led to one of them (the run the agent's reply names), oldest first
  const notesOn = (runs: readonly string[]) => all.filter((v) => isNote(v) && ((v.parentRun !== null && runs.includes(v.parentRun)) || (v.run !== null && runs.includes(v.run)))).map(toPage);
  // the top bar's rule for who approves the art, on the Library, a thing and the shelf
  const approval = safe(() => approvalBar(root, views, toPage, now, env), null);
  const bar = approval ? { approval } : {};
  if (name === 'workshop') {
    const library = safe(() => workshopLibrary(root, opts), null);
    if (!library) return { trouble: 'cannot-read', now: at };
    // the open requests, and those declined in the last three days (the agent's reason stays one press away)
    const recent = (v: RunRequestView) => v.state === 'declined' && now.getTime() - Date.parse(v.since) < 3 * 86_400_000;
    const open = views.filter((v) => v.state === 'sent' || v.state === 'seen' || v.state === 'asked' || v.state === 'running' || recent(v)).map(toPage);
    const body: WsLibraryAnswer = { library, asked: open, listening, ...bar };
    return answer(body, had, at);
  }
  if (name === 'workshop-thing') {
    const thing = safe(() => workshopThing(root, query.get('id') ?? '', opts), null);
    if (!thing) return { none: true, now: at };
    const body: WsThingAnswer = { thing, asked: about(thing.requests.map((q) => q.n)), listening, ...bar, notes: notesOn(thing.lanes.map((l) => l.run)) };
    return answer(body, had, at);
  }
  if (name === 'workshop-dock') {
    const dock = safe(() => workshopDock(root, query.get('run') ?? '', { ...opts, now: now.getTime() }), null);
    if (!dock) return { none: true, now: at };
    const body: WsDockAnswer = { dock, asked: about(dock.requests.map((q) => q.n)), listening, notes: notesOn([dock.run]) };
    return answer(body, had, at);
  }
  if (name === 'workshop-compare') {
    const compare = safe(() => workshopCompare(root, query.get('id') ?? '', query.get('stage') ?? '', opts), null);
    if (!compare) return { none: true, now: at };
    const body: WsCompareAnswer = { compare };
    return answer(body, had, at);
  }
  if (name === 'workshop-runs') {
    const runs = safe(() => workshopRunList(root, opts), null);
    if (!runs) return { trouble: 'cannot-read', now: at };
    // the requests not carried out yet that ask for a run (a change of who approves the art is the top bar's)
    const open = views.filter((v) => v.kind !== 'approval' && (v.state === 'sent' || v.state === 'seen' || v.state === 'asked' || (v.state === 'running' && v.run === null))).map(toPage);
    const body: WsRunsAnswer = { runs, asked: open, listening, ...bar };
    return answer(body, had, at);
  }
  // A new estimate may arrive while a slower shelf response is still in flight.
  const methods = versionOf(readyStamp(root, opts.env));
  const shelf = await workshopShelf(root, opts).catch(() => null);
  if (!shelf) return { trouble: 'cannot-read', now: at };
  const body: WsShelfAnswer = { shelf, listening, methods, ...bar };
  return answer(body, had, at);
}

/**
 * `workshop-entry` (`recipe`, `preset`): the steps of a recipe a run can start at and what each asks to be brought;
 * `workshop-fits` (`recipe`, `preset`, `step`, `input`, `with`: a brought file's id or a take word, and `input.<name>`:
 * the recipe inputs typed so far, for the size the step makes): whether it fits that ask. `{ none: true }` where the
 * recipe, the step, the input or the file is not here (the request is held to the same checks when it is sent).
 */
function entryAnswer(root: string, name: 'workshop-entry' | 'workshop-fits', query: URLSearchParams, env: Env, at: string): WsAnswer {
  const recipe = query.get('recipe') ?? '';
  const preset = query.get('preset') || null;
  if (name === 'workshop-entry') {
    const steps = safe(() => entrySteps(root, recipe, preset, env), null);
    if (!steps) return { none: true, now: at };
    const body: WsEntryAnswer = { steps: steps.map((s) => ({ id: s.id, stage: s.stage, title: s.title, canStart: s.canStart, ...(s.why !== null ? { why: s.why } : {}), asks: s.asks.map((a) => ({ ...a })), canSkip: s.canSkip, ...(s.skipWhy !== undefined ? { skipWhy: s.skipWhy } : {}), canStop: s.canStop, ...(s.alone ? { alone: true } : {}) })) };
    return answer(body, query.get('v'), at);
  }
  const inputs: Record<string, string> = {};
  for (const [k, v] of query) if (k.startsWith('input.') && k.length > 6) inputs[k.slice(6)] = v;
  const fit = safe(() => bringFit(root, recipe, preset, query.get('step') ?? '', query.get('input') ?? '', query.get('with') ?? '', inputs, env), null);
  if (!fit) return { none: true, now: at };
  const m = measuredOf(fit.facts);
  const measured = m?.kind === 'image' && m.w !== null && m.h !== null ? `${m.w}×${m.h}` : factWords(fit.facts);
  const body: WsFitsAnswer = { ok: !fit.missed.length, measured, becomes: fit.becomes, ...(fit.missed.length ? { miss: fit.missed.join('; ') } : {}), ...cleanWords(fit.clean) };
  return answer(body, query.get('v'), at);
}

/** What a sprite clean will do with a brought picture, for the fit's badge: how, the art's size as read and once resized, its art pixel, its line. */
function cleanWords(c: BringFit['clean']): Pick<WsFitsAnswer, 'how' | 'art' | 'to' | 'cell' | 'long'> {
  if (!c) return {};
  const wh = (p: readonly number[] | null | undefined) => (p ? `${p[0]}×${p[1]}` : undefined);
  return { ...(c.how ? { how: c.how } : {}), ...(c.art ? { art: wh(c.art) } : {}), ...(c.to ? { to: wh(c.to) } : {}), ...(c.art && c.cell ? { cell: c.cell } : {}), long: c.text.replace(/(\d)x(\d)/g, '$1×$2') };
}

/** A request number as the form sends it, or null. */
const numberOf = (v: unknown) => (typeof v === 'string' && /^[1-9]\d{0,3}$/.test(v) ? Number(v) : null);

/**
 * The Workshop's sends (`action`): `workshop-request` writes a run request (refused, in the owner's words, as the command
 * that would carry it out refuses it); `workshop-withdraw` takes one back (refused once the agent says a run of it is
 * running, or it is done or declined). `workshop-answer` answers the latest question on a brief with a recorded choice.
 * `workshop-art-reference` pins or removes a view and returns the updated `look`.
 * `workshop-edit` edits a note (`name`, `items`: the note kit's send), which
 * becomes its next revision, sent to the agent again (editNoteRequest); `workshop-bring` keeps a file the owner dropped (`file`, a data URL) for a run that starts part way, and
 * answers what it is (WsBringAnswer). `{ json: { ok: true, request } }` or `{ json: { ok: false, error } }` (with
 * `field`: the recipe input a refusal is about), never a throw; null for another action.
 * A send forgets what the Workshop kept, so the next read shows it.
 */
export function workshopSubmit(form: URLSearchParams, root: string | null, state: WorkshopHolder, now: Date): { json: { ok: true; request: WsRequestView; prior?: boolean } | { ok: false; error: string; field?: string; decision?: string; code?: 'offer-changed'; n?: number } | WsBringAnswer | ArtReferenceAnswer | { ok: true; quote: WsCostAnswer } } | null {
  const action = form.get('action');
  if (!(WORKSHOP_ACTIONS as readonly (string | null)[]).includes(action)) return null;
  if (!root) return { json: { ok: false, error: 'Home cannot read the game folder. Your agent has the detail. Nothing was lost.' } };
  try {
    if (action === 'workshop-cost') {
      const quote = quoteOf(root, form, process.env);
      return { json: quote ? { ok: true, quote } : { ok: false, error: 'Could not check this cost.' } };
    }
    if (action === 'workshop-art-reference') return { json: editArtReference(root, form) };
    if (action === 'workshop-bring') return { json: bringAnswer(root, form.get('file')) };
    if (action === 'workshop-request' || action === 'workshop-receipt') {
      // a look to match named by a Library thing's id: its name and the paths it has in the game
      const things: ThingFinder = (id) => {
        const t = safe(() => workshopThing(root, id, { requests: [] }), null);
        return t ? { name: t.name, paths: [...t.paths] } : null;
      };
      if (action === 'workshop-receipt' || form.has('intent') || form.has('offer')) {
        const ids = form.getAll('intent');
        const epoch = workshopOrigin(root, state);
        const keys = [...form.keys()];
        const lookup = action === 'workshop-receipt' && !form.has('kind');
        if (keys.length !== new Set(keys).size || !ids[0] || !epoch ||
          (lookup && keys.some((k) => k !== 'action' && k !== 'token' && k !== 'intent'))) return { json: { ok: false, decision: 'uncertain', error: 'Check the original game and draft.' } };
        const ask = action === 'workshop-request' || form.has('kind') ? parseRunRequestForm(form) : null;
        const result = requestReceipt(root, ids[0], ask, now, things, action === 'workshop-request' && ids[0].startsWith(epoch + '.'), form.get('offer') ?? undefined);
        if (!result.ok) return { json: { ok: false, error: result.words, decision: result.decision,
          ...(result.code === 'recipe-request-offer' ? { code: 'offer-changed' as const } : {}),
          ...(result.field ? { field: result.field } : {}), ...(result.n ? { n: result.n } : {}) } };
        return { json: { ok: true, prior: result.prior, request: pageRequest(root, result.request, recipeTitle(root, result.request.recipe, state)) } };
      }
      const out = writeRunRequest(root, parseRunRequestForm(form), now, { things });
      return { json: out.ok ? { ok: true, request: pageRequest(root, out.request, recipeTitle(root, out.request.recipe, state)) } : { ok: false, error: out.words, ...(out.field ? { field: out.field } : {}) } };
    }
    const n = numberOf(form.get('n'));
    if (n === null) return { json: { ok: false, error: 'That request is not here.' } };
    const out = action === 'workshop-answer' ? answerBriefRequest(root, n, { rev: numberOf(form.get('rev')), choiceId: form.get('choiceId'), choice: form.get('choice') }, now)
      : action === 'workshop-edit' ? editNoteRequest(root, n, { name: form.get('name'), items: form.get('items') }, now) : withdrawRunRequest(root, n, now);
    return { json: out.ok ? { ok: true, request: pageRequest(root, out.request, recipeTitle(root, out.request.recipe, state)) } : { ok: false, error: out.words, ...(out.field ? { field: out.field } : {}) } };
  } catch {
    return { json: { ok: false, error: 'Home could not save that. Tell your agent.', ...(action === 'workshop-receipt' || form.has('intent') ? { decision: 'uncertain' } : {}) } };
  } finally {
    state.workshop = null;
    dropWorkshop();
  }
}

/**
 * A file the owner dropped, kept (requests.mts writeBrought: its type by its first bytes, its size, a name the server
 * chooses): its id, its address on the page (served by index, as every Workshop picture), what it measures and in words.
 */
function bringAnswer(root: string, file: string | null): WsBringAnswer {
  const out = writeBrought(root, file);
  if (!out.ok) return { ok: false, error: out.words };
  const facts = safe(() => measureFacts(out.file, out.id), null);
  const hash = fileHashNow(out.file, out.id);
  const bytes = safe(() => statSync(out.file).size, null);
  const src = hash !== null && bytes !== null ? safe(() => pictureSrc(root, { kind: 'kept', path: broughtPath(out.id), hash, bytes }, out.kind === 'mesh' ? 'mesh' : 'picture'), null) : null;
  return { ok: true, id: out.id, src, measured: measuredOf(facts), words: factWords(facts), kind: out.kind };
}

/** The owner's set-aside of a result the agent approved (Home's form field `action`): their own word, which the page writes itself. */
export const WORKSHOP_SET_ASIDE = 'workshop-set-aside';

/** The owner's words for each refusal of setAsideFit. */
const ASIDE_REFUSED: Readonly<Record<SetAsideMisfit['code'], string>> = Object.freeze({
  candidate: 'The bake-off\'s pick decides this result. Open the pick.',
  sealed: 'This result can no longer be set aside.',
  'in-game': 'Only you set it aside.',
  said: 'You set it aside already.',
  misfit: 'This result cannot be set aside now. The page shows it again.',
});

/** What the set-aside answers: what it wrote (`late`: the result is in the game and stays there until it is made again), or why not. */
export type WorkshopAsideAnswer = { json: { ok: true; aside: { run: string; result: string; late: boolean } } | { ok: false; error: string } };

/**
 * `workshop-set-aside` (`run`, `result`, `why`): the owner sets a result aside, their reason required as the approval
 * page requires it. Held to the one rule `recipe set-aside --by person` is held to (choices.mts setAsideFit: a candidate
 * of an undecided bake-off, a run sealed other than approved, a result that did not ship after the seal, a second word on
 * a result in the game, a result whose state does not fit), and to a word on the result written and not folded yet (a
 * second send of the same), refused in the owner's words; written as their choice from Home (`via: 'home'`). The agent's next `recipe advance` carries it on (a result in the game is handed to it to make
 * again as a fork); the page runs nothing. Never a throw; null for another action. It forgets what the Workshop kept.
 */
export function workshopSetAside(form: URLSearchParams, root: string | null, state: WorkshopHolder): WorkshopAsideAnswer | null {
  if (form.get('action') !== WORKSHOP_SET_ASIDE) return null;
  const refuse = (error: string): WorkshopAsideAnswer => ({ json: { ok: false, error } });
  if (!root) return refuse('Home cannot read the game folder. Your agent has the detail. Nothing was lost.');
  try {
    const run = form.get('run');
    const result = form.get('result');
    const why = whyOf(form.get('why'));
    if (why === false) return refuse('Say why in one line of at most 2000 characters.');
    if (!why) return refuse('Say why you set it aside: your agent reads it when it makes this again.');
    const cur = run !== null && RUN_ID_RE.test(run) ? runNow(root, run, { fresh: true }) : null;
    if (run === null || !cur) return refuse('That run is not here.');
    if (cur.damaged.length) return refuse('That run\'s record does not read. Your agent has the detail.');
    if (result === null || !cur.view.results.some((r) => r.name === result)) return refuse('That result is not here.');
    const checked = setAsideFit(root, cur, result, 'person');
    if ('misfit' in checked) return refuse(ASIDE_REFUSED[checked.misfit.code]);
    // a word on it written and not folded yet (a second tab, a double send), or a cancel of the run: the list offers no
    // second one either; the agent's next advance folds the first
    const waiting = unfoldedChoices(root, run, cur.events).flatMap((c) => (c.choice ? [c.choice] : []));
    if (waiting.some((c) => c.kind === 'set-aside' && c.result === result)) return refuse(ASIDE_REFUSED.said);
    if (waiting.some((c) => c.kind === 'cancel' || (c.kind === 'approve' && c.result === result))) return refuse('Your agent has a word on this result already. The page shows it again.');
    writeSetAside(root, run, checked.fit, { result, by: 'person', why, via: 'home' });
    return { json: { ok: true, aside: { run, result, late: checked.fit.late } } };
  } catch {
    return refuse('Home could not save that. Tell your agent.');
  } finally {
    state.workshop = null;
    dropWorkshop();
    dropScan();
  }
}
