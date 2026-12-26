// A pick among the takes of a recipe run's step: the kind of review (./review-page.mts) whose place in the Home page is
// `#/review/take-<run>-<step>`. Each take is shown twice: as painted (the whole picture fitted to its card, at a
// whole-number zoom when it is small) and at game size on the game's ground (brought down to the sprite's size from the
// run's `size` input and shown at the game's scale on its newest capture, or on a plain ground at a preview scale; for a
// painting, a rough preview before cleaning). A press or a number key chooses a take, and "Pick this one" (or Enter)
// records it: one choice file for the run (recipe-home.mts: `by: 'person'`, `via: 'home'`); the agent's `pixelriver
// recipe advance <run>` folds it, or, when nothing after the pick can spend or needs the agent, the worker Home starts
// for it (recipe-home.mts finishInHome). Its pictures are the page's files from TAKE_FILE_BASE.
//
// The shared look of the two recipe reviews (this one and the approval, ./review-result.mts) is registered here, with
// the pick: ./review-result.mts imports this module for it.
import { createHash } from 'node:crypto';
import { isRecord } from './guards.mts';
import { MAX_NOTE_ITEMS, MAX_NOTE_NAME, MAX_NOTE_TEXT } from './play.mts';
import { MARK_INK, REVIEW_TAGS, SAMPLE_GROUNDS } from './play-review.mts';
import { costWords, dropScan, endedWords, factWords, fileSrc, finishInHome, groundData, homeGoesOn, MAX_CANDIDATES, providerName, scanRuns, sizeOf, stagesOf, subjectWords, takeKey, takeRefOf, TAKE_FILE_BASE, TAKE_FILE_END, TAKE_KEY_RE, valueWords, waitOf } from './recipe-home.mts';
import type { StartWorker, TakeWait } from './recipe-home.mts';
import { registerReviewKind } from './review-page.mts';
import { takeView } from './review-take.page.mjs';
import { pickMisfit, writeChoice } from './recipes/choices.mts';
import { runTag } from './recipes/workshop-data.mts';
import type { Take } from './recipes/takes.mts';
import { CHECKER } from './ui-kit.mts';
import { MAX_PEN_POINTS } from './targets.mts';
import { MAX_REASON } from './services/bakeoff.mts';
import type { StageWord, TakeCard, TakePageData } from './review-take.page.mjs';

/** What the shell's note editor reads from every review's data (the recipe reviews take no notes). */
export const SHELL = Object.freeze({ tags: REVIEW_TAGS, ink: MARK_INK, grounds: SAMPLE_GROUNDS, base: { note: 0, item: 0 }, images: [], notes: [], limits: { text: MAX_NOTE_TEXT, name: MAX_NOTE_NAME, items: MAX_NOTE_ITEMS, penPoints: MAX_PEN_POINTS, reason: MAX_REASON } });
/** The longest reason a send keeps (a choice's `why` is one line of at most this many characters). */
export const MAX_WHY = 2000;
/** With no capture, the game-size view is drawn about this many screen pixels across (a whole-number preview scale). */
const PREVIEW_PX = 128;
type Env = Readonly<Record<string, string | undefined>>;
type Answer = { json: { ok: true; review: unknown } | { ok: false; error: string; gone?: true } };

/** The environment a page's ctx carries (Home's own), else this process's. */
export function envOf(ctx: unknown): Env {
  const env = typeof ctx === 'object' && ctx !== null ? Reflect.get(ctx, 'env') : undefined;
  if (typeof env !== 'object' || env === null) return process.env;
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

/**
 * What starts a run's worker when Home goes on from an answer (recipe-home.mts finishInHome): the page context's
 * `deps.startWorker` (the tests' seam; the page server's runPage call passes none), else the real one.
 */
export function starterOf(ctx: unknown): StartWorker | undefined {
  const deps = typeof ctx === 'object' && ctx !== null ? Reflect.get(ctx, 'deps') : undefined;
  const f = typeof deps === 'object' && deps !== null ? Reflect.get(deps, 'startWorker') : undefined;
  return typeof f === 'function' ? (root, run, opts) => Reflect.apply(f, undefined, [root, run, opts]) : undefined;
}

/** A reason from the page: one line, trimmed, at most MAX_WHY characters; null for none; false when it is not one line. */
export function whyOf(raw: unknown): string | null | false {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return false;
  const t = raw.trim();
  if (!t) return null;
  return t.length > MAX_WHY || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(t) ? false : t;
}

/** The size the game shows the sprite at: the run's `size` input (WxH), or null. */
export function spriteSize(inputs: Readonly<Record<string, unknown>>): { w: number; h: number } | null {
  const m = typeof inputs.size === 'string' ? /^([1-9]\d{0,3})x([1-9]\d{0,3})$/.exec(inputs.size) : null;
  return m ? { w: Number(m[1]), h: Number(m[2]) } : null;
}

/** The whole-number scale a sprite of this size is previewed at with no capture (about PREVIEW_PX across). */
export const previewScale = (w: number, h: number) => Math.max(1, Math.floor(PREVIEW_PX / Math.max(w, h)));

/** The options an attempt of the run ran with (what it resolved, else what it asked); none for a take another run holds. */
function optionsOf(w: TakeWait, t: Take): Record<string, unknown> {
  if (t.run !== null) return {};
  const a = w.cur.model.steps.get(t.step)?.attempts.find((x) => x.attempt === t.attempt);
  const o = a?.finished?.resolved ?? a?.started.options;
  return typeof o === 'object' && o !== null && !Array.isArray(o) ? Object.fromEntries(Object.entries(o)) : {};
}

/** The step's option that sets how many takes one call makes (`image`'s `n`): no difference between takes. */
const countOption = (w: TakeWait, step: string) => w.cur.model.steps.get(step)?.contract?.count ?? null;

/** Whether a take is an animated picture: a GIF of several frames, which the page shows playing. */
const moving = (t: Take) => isRecord(t.facts) && t.facts.format === 'gif' && typeof t.facts.frames === 'number' && t.facts.frames > 1;
/** Whether facts are a .glb mesh's: the 3D viewer opens it. */
export const isGlb = (facts: unknown) => isRecord(facts) && facts.kind === 'mesh' && facts.format === 'glb';

/**
 * The two views of a take: as painted, and at game size (the sprite's size, at the game's scale or a preview scale).
 * Only a take that is one picture of the thing at about the sprite's proportions (within a factor of 2) has the second:
 * a strip of poses or an animated GIF is no one frame of the game, so it is shown as painted alone (a GIF playing).
 * Each caption is short; `long` says it whole (the page's title text).
 */
function viewsOf(w: TakeWait, t: Take, known: boolean, k: number) {
  const size = sizeOf(t.facts);
  if (!size) return { painted: null, game: null };
  const painted = { w: size.w, h: size.h, caption: `${size.w}×${size.h}`, long: `as painted, ${size.w}×${size.h} px${moving(t) ? ', playing' : ''}` };
  const sprite = spriteSize(w.cur.header.inputs) ?? (size.w <= PREVIEW_PX && size.h <= PREVIEW_PX ? size : null);
  if (!sprite) return { painted, game: null };
  const aspect = (size.w / size.h) / (sprite.w / sprite.h);
  if (moving(t) || aspect >= 2 || aspect <= 0.5) return { painted, game: null };
  const shrunk = size.w > sprite.w || size.h > sprite.h;
  const scale = known ? k : previewScale(sprite.w, sprite.h);
  const where = known ? `on the game's ground, ×${scale} as in the game` : `on a plain ground, shown ×${scale}: the game has no capture yet, so its scale is not known`;
  const rough = shrunk ? '. A rough preview: the painting brought down before it is cleaned' : '';
  return { painted, game: { w: sprite.w, h: sprite.h, scale, caption: known ? `in game ×${scale}` : `×${scale} preview`, long: `at game size, ${sprite.w}×${sprite.h}, ${where}${rough}` } };
}

/** The candidates as cards: a name, the picture's address, its two views, what was measured and what differs from the others. */
function cards(w: TakeWait, known: boolean, k: number): TakeCard[] {
  const tries = [...new Set(w.candidates.map((t) => `${t.run ?? ''}:${t.attempt}`))];
  const opts = w.candidates.map((t) => optionsOf(w, t));
  const step = w.candidates[0]?.step ?? '';
  const skip = new Set(['prompt', countOption(w, step) ?? '']);
  const keys = [...new Set(opts.flatMap((o) => Object.keys(o)))].filter((x) => !skip.has(x)).sort();
  const varies = keys.filter((x) => new Set(opts.map((o) => JSON.stringify(o[x] ?? null))).size > 1);
  const picked = w.cur.model.steps.get(w.step)?.picks.at(-1)?.take;
  const sent = w.choice?.choice?.take ?? null;
  return w.candidates.map((t, i) => {
    const tryNo = tries.indexOf(`${t.run ?? ''}:${t.attempt}`);
    const inTry = w.candidates.filter((x, j) => j < i && x.attempt === t.attempt && x.run === t.run).length + 1;
    const name = tries.length > 1 ? `${tryNo === 0 ? 'First try' : tries.length === 2 ? 'Re-roll' : `Re-roll ${tryNo}`}, take ${inTry}` : `Take ${i + 1}`;
    const differs = varies.flatMap((x) => {
      const v = valueWords(opts[i][x]);
      return v === null ? [] : [`${x}: ${v}`];
    });
    const same = (r: unknown) => typeof r === 'object' && r !== null && Reflect.get(r, 'attempt') === t.attempt && (Reflect.get(r, 'index') ?? null) === (t.index ?? null) && (Reflect.get(r, 'run') ?? null) === t.run;
    const missing = w.missing.includes(takeKey(t));
    const src = missing ? null : fileSrc(w.slots[`take:${takeKey(t)}`]);
    return {
      key: takeKey(t), name, src, missing, ...viewsOf(w, t, known, k), moving: moving(t),
      // a .glb mesh: the page opens it in the 3D viewer at this address
      model: src !== null && isGlb(t.facts) ? src : null,
      facts: missing ? 'its file is not on this machine, so it cannot be shown or picked here' : factWords(t.facts) || 'a file that cannot be shown here',
      differs, picked: w.state === 'sent' ? same(sent) : w.state === 'done' ? same(picked) : false,
    };
  });
}

/**
 * What stands beside the takes of the step they come from, in a person's words: its latest try may have been billed and
 * never answered, or failed, or its call made fewer takes than it owes. Null when nothing does.
 */
function besideWords(w: TakeWait): { say: string; long: string } | null {
  const m = w.cur.model.steps.get(w.candidates[0]?.step ?? '');
  if (!m || m.reused) return null;
  const latest = m.attempts.filter((a) => !a.stale && a.finished).at(-1);
  const owed = m.body?.takes ?? 1;
  const n = w.candidates.length + w.cut;
  if (latest?.outcome === 'unclear') return { say: 'Later paid call unclear', long: 'One more try of this step, sent after these takes, never answered, and it may have been billed: your agent tells you about it and asks before it sends it again. Picking one of these takes spends nothing.' };
  if (latest?.outcome === 'failed') return { say: 'Later try failed', long: 'One more try of this step, made after these takes, failed: these takes stand, and you can pick one of them.' };
  if (n < owed) return { say: `${n} of ${owed} takes came`, long: `The step asked for ${owed} takes and ${n === 1 ? 'one came' : `${n} came`}: pick ${n === 1 ? 'it' : 'one'}, or tell your agent to ask for more (that is paid again).` };
  return null;
}

/** The stamp of the candidates on show: a send names it, and one made against other candidates is refused. */
const stampOf = (w: TakeWait) => createHash('sha256').update(w.candidates.map((t) => `${takeKey(t)}=${t.hash}`).join('\n')).digest('hex').slice(0, 16);

/** The options of a painting a page never lists among its settings: how the call is made, not what a person weighs. */
const PAGE_LEAVES_OUT: readonly string[] = Object.freeze(['purpose', 'format', 'provider']);

/**
 * A stage strip with the fewest words: a stage still to come or skipped says nothing more than its name, one kept from
 * an earlier run says "kept"; the stage's own words stay in full where the person acts or something failed.
 */
export function shortStages(stages: readonly StageWord[]): StageWord[] {
  return stages.map((s) => ({ ...s, word: `${s.word.charAt(0).toUpperCase()}${s.word.slice(1)}`, says: s.tone === 'later' || s.tone === 'skipped' ? '' : s.says === 'kept from an earlier run' ? 'kept' : s.says === 'a check failed' ? 'failed' : s.says }));
}

/** "a, b and c". */
const listed = (l: readonly string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : (l[0] ?? ''));

/**
 * The pick `id` as the page gets it, or null for another id, a run that is not here, or a pick that is the agent's.
 * Beside the shell's fields: its state (`wait`; `sent`: recorded and waiting for the agent; `done`: in the run;
 * `ended`: the run no longer waits on it, with what happened), the words, the stages, the candidates as cards with their
 * two views, the ground and the game scale, the settings and what the run uses.
 */
export function data(root: string, id: string, ctx?: unknown): (TakePageData & typeof SHELL) | null {
  const env = envOf(ctx);
  const w = waitOf(root, id, env);
  if (!w || w.kind !== 'take') {
    const ended = /^take-/.test(id) ? endedWords(root, id, env) : null;
    return ended ? { ...SHELL, ...emptyPage(), where: 'No longer waiting', state: 'ended', title: ended.title, lede: ended.lede } : null;
  }
  const scan = scanRuns(root, env);
  const g = groundData(scan.ground, w.slots.ground);
  const what = subjectWords(w.cur);
  const What = `${what.charAt(0).toUpperCase()}${what.slice(1)}`;
  const n = w.candidates.length;
  const src = w.cur.model.steps.get(w.candidates[0]?.step ?? '');
  const tries = new Set(w.candidates.map((t) => `${t.run ?? ''}:${t.attempt}`)).size;
  const later = [...new Set(w.cur.view.steps.slice(w.cur.view.steps.findIndex((s) => s.id === w.step) + 1).filter((s) => s.state !== 'skipped').map((s) => s.stage))];
  const goesOn = later.length ? `it goes on to the ${listed(later.map((s) => `“${s}”`))} stage${later.length > 1 ? 's' : ''}` : 'the run is done';
  const all = cards(w, g.scale.known, g.scale.k);
  const chosen = all.find((c) => c.picked) ?? null;
  const first = src?.attempts.find((a) => !a.stale && a.finished);
  const raw = first?.finished?.resolved ?? first?.started.options;
  const count = countOption(w, src?.id ?? '');
  // who made them, in a person's words: the provider whose model painted them, or the agent drawing in code
  const by = first?.finished?.provider;
  const providerId = typeof by === 'object' && by !== null && typeof Reflect.get(by, 'id') === 'string' ? String(Reflect.get(by, 'id')) : null;
  const maker = src?.kind === 'agent' ? 'your agent, in code' : providerId !== null ? providerName(providerId) : (src?.contract?.command ?? 'a tool');
  const settings: Array<[string, string]> = [['By', maker]];
  for (const [k, v] of typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Object.entries(raw) : []) {
    // what the person weighs, each by the option's own name: never the count, the purpose, the format or the provider
    const words = k === count || PAGE_LEAVES_OUT.includes(k) ? null : valueWords(v);
    if (words !== null && settings.length < 4) settings.push([k, words]);
  }
  settings.push(['Uses', costWords(w.cur, src ? [src.id] : null).replace(/^Uses /, '').replace(/\.$/, '')]);
  const last = w.cur.model.steps.get(w.step)?.picks.at(-1);
  const why = w.state === 'sent' ? (w.choice?.choice?.why ?? null) : w.state === 'done' && typeof last?.why === 'string' ? last.why : null;
  return {
    ...SHELL,
    ...g,
    where: w.state === 'wait' ? 'Pick a take' : 'Your pick',
    locked: null,
    state: w.state,
    review: stampOf(w),
    // the run by its number in its thing, as the Workshop names it (no number: none, never its id)
    eyebrow: ((tag) => `${w.cur.model.recipe.title}${tag ? ` · Run ${tag.n}` : ''}`)(runTag(root, w.run, { env })),
    title: w.state === 'wait' ? `${What}: pick one` : `${What}: picked`,
    // the long form: the page's title text, never a paragraph
    lede: `${n === 1 ? 'One take' : `${n + w.cut} takes`}${tries > 1 ? ` in ${tries} tries` : ''} of ${what}, made by the ${w.cur.model.recipe.title} recipe. ${w.state === 'wait' ? `The one you pick is the one ${goesOn === 'the run is done' ? 'the run keeps' : `that ${goesOn.slice(3)}`}. Picking spends nothing: the page records it and the run goes on from there.` : ''}`.trim(),
    stages: shortStages(stagesOf(w.cur, w.step, w.state === 'wait' ? 'your pick' : w.state === 'sent' ? 'recorded' : 'picked')),
    cards: all,
    cut: w.cut ? { say: `${w.cut} more not shown`, long: `${w.cut} more ${w.cut === 1 ? 'take is' : 'takes are'} not shown here (Home shows ${MAX_CANDIDATES}): pixelriver recipe status ${w.run} lists every take, and your agent can pick one of them for you.` } : null,
    ignored: w.ignored ? `Not taken: ${w.ignored.why}` : null,
    beside: besideWords(w),
    differs: tries > 1 ? 'What differs' : `Same for all ${n}`,
    settings,
    next: `The run goes on from your pick: ${goesOn}.`,
    done: w.state === 'sent' ? `Recorded: ${chosen ? chosen.name.toLowerCase() : 'your pick'}` : w.state === 'done' ? `Picked: ${chosen ? chosen.name.toLowerCase() : 'a take'}` : null,
    // a pick Home went on from itself: the run goes on, no agent needed
    homeGoes: w.state === 'sent' && w.choice !== null && homeGoesOn(root, w.run, w.choice.name),
    why,
  };
}

/** The fields of a page with no candidates (one whose run no longer waits on it). */
function emptyPage(): Omit<TakePageData, 'where' | 'state' | 'title' | 'lede'> {
  return { locked: null, review: '', eyebrow: 'No longer waiting', stages: [], cards: [], cut: null, ignored: null, beside: null, differs: '', settings: [], next: '', done: null, homeGoes: false, why: null, ground: { src: null, w: 0, h: 0, words: '' }, scale: { k: 1, known: false, words: '' } };
}

/** The candidates' pictures and the ground, by index (see recipe-home.mts scanRuns): only the files of the reviews there are. */
export function files(root: string, ctx?: unknown): string[] {
  const out: string[] = [];
  try {
    scanRuns(root, envOf(ctx)).files.forEach((f, n) => {
      if (n >= TAKE_FILE_BASE && n <= TAKE_FILE_END) out[n] = f;
    });
  } catch {
    return [];
  }
  return out;
}

/**
 * A send of the page: `action=pick` with `take` (a candidate's key), `stamp` (the candidates it was made against) and
 * `why` (optional). Refused for a review that no longer waits on the person, a second send, candidates that changed, a
 * take that is no candidate now or whose file is not here; else it writes one choice file (naming the run that holds a
 * take a fork reused) and answers with the review as it is now.
 */
export function onSubmit(form: URLSearchParams, root: string, ctx?: unknown): Answer {
  const refuse = (error: string, gone = false): Answer => ({ json: gone ? { ok: false, error, gone: true } : { ok: false, error } });
  const id = form.get('review') ?? '';
  const env = envOf(ctx);
  const w = waitOf(root, id, env);
  if (!w || w.kind !== 'take') return refuse('This pick is no longer open. Go back to Home.', true);
  if (form.get('action') !== 'pick') return refuse('Unknown action.');
  if (w.state !== 'wait') return refuse(w.state === 'sent' ? 'Your pick is recorded already: your agent goes on from it.' : 'This pick was made already.');
  const key = form.get('take') ?? '';
  if (!TAKE_KEY_RE.test(key)) return refuse('That is not one of the takes.');
  if (form.get('stamp') !== stampOf(w)) return refuse('The takes changed while you looked. The page shows them again: pick once more.');
  const why = whyOf(form.get('why'));
  if (why === false) return refuse(`Say why in one line of at most ${MAX_WHY} characters.`);
  const t = w.candidates.find((c) => takeKey(c) === key);
  if (t && w.missing.includes(key)) return refuse('That take\'s file is not on this machine, so it cannot be picked here.');
  const misfit = t ? pickMisfit(w.cur.model, w.cur.view, w.step, takeRefOf(t)) : 'no such take';
  if (!t || misfit !== null) return refuse('That take is not one you can pick now. Go back to Home.');
  try {
    const name = writeChoice(root, w.run, { kind: 'pick', step: w.step, take: takeRefOf(t), by: 'person', via: 'home', ...(why ? { why } : {}) });
    // a pick whose run has nothing after it that can spend or needs the agent goes on at once (recipe-home.mts finishInHome)
    finishInHome(root, w.run, name, env, { start: starterOf(ctx) });
  } catch {
    return refuse('Home could not record your pick. Try again, or tell your agent which take you want.');
  }
  dropScan();
  return { json: { ok: true, review: data(root, id, ctx) } };
}

/**
 * The look of the two recipe reviews (the pick's and the approval's): the shell's own rows give way to one page of the
 * Workshop's look, a column of at most 1160 px, under the shell's top bar.
 */
export const RECIPE_CSS = `<style>
.app.review.is-recipe{--strip-w:0px;--rv-tools-h:0px;--panel-w:0px}
.app.review.is-recipe>.rstrip,.app.review.is-recipe>.rv-tools,.app.review.is-recipe>.rv-main:not(.rk-stage),.app.review.is-recipe>.rv-act,.app.review.is-recipe>.rv-panel{display:none}
.app.review.is-recipe [data-fk="rv-help"]{display:none}
.rk-stage{grid-row:2/-1;grid-column:1/-1;min-height:0;overflow:auto;background:var(--bg);outline:none}
.rk-stage>.rv-line{position:sticky;top:0;z-index:2}
.rk-col{width:100%;max-width:1160px;margin:0 auto;padding:22px 24px 72px}
.rk-eyebrow{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}
.rk-flag{display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 7px;border-radius:var(--r-sm);background:var(--edt);color:var(--edt-ink);font:700 11px/1 var(--font-ui);white-space:nowrap}
.rk-col h1{margin:0 0 8px;font:700 clamp(22px,1.6vw + 10px,30px)/1.2 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em;text-wrap:balance}
.rk-col h2{margin:26px 0 10px;font:700 15px/1.3 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.rk-lede{margin:0;max-width:80ch;color:var(--muted);font-size:var(--fs-read);line-height:1.5}
.rk-sits{display:flex;flex-wrap:wrap;align-items:stretch;margin:18px 0 4px;padding:0;list-style:none}
.rk-sits li{position:relative;display:flex;flex-direction:column;gap:2px;min-width:104px;padding:8px 14px 8px 16px;border:1px solid var(--line);border-left-width:0;background:var(--surface-1);font-size:12px}
.rk-sits li:first-child{border-left-width:1px;border-radius:var(--r-md) 0 0 var(--r-md)}
.rk-sits li:last-child{border-radius:0 var(--r-md) var(--r-md) 0}
.rk-sits li+li::before{content:"";position:absolute;left:-5px;top:13px;width:8px;height:8px;border-top:1px solid var(--line-field);border-right:1px solid var(--line-field);background:var(--surface-1);transform:rotate(45deg);z-index:1}
.rk-sits b{font-size:12.5px}
.rk-sits span{color:var(--muted);font-size:11.5px}
.rk-sits li.t-you{background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);box-shadow:inset 0 2px var(--edt)}
.rk-sits li.t-you span{color:var(--edt)}
.rk-sits li.t-later b,.rk-sits li.t-later span,.rk-sits li.t-skipped b,.rk-sits li.t-skipped span{color:var(--faint);font-weight:400}
.rk-sits li.t-bad span{color:var(--rej)}
.rk-pic{position:relative;display:block;overflow:hidden;margin:0 auto;border-radius:var(--r-sm);${CHECKER(8)}}
.rk-pic.plain{background:var(--line-field)}
.rk-pic>img,.rk-pic>canvas{position:absolute;display:block;max-width:none;user-select:none;-webkit-user-drag:none}
.rk-pic>.px{image-rendering:pixelated}
.rk-file{display:grid;place-items:center;min-height:96px;padding:12px;border:1px solid var(--line);border-radius:var(--r-md);background:var(--surface-2);color:var(--muted);text-align:center}
.rk-3d{display:flex;flex-direction:column;min-width:0;border:1px solid var(--line);border-radius:var(--r-md);background:var(--stage);overflow:hidden}
.rk-3d-in{position:relative;height:clamp(200px,32vh,320px)}
.rk-3d .rv-ctl{padding:0 6px}
.rk-3d.is-still{align-items:center;justify-content:center;gap:12px;height:calc(clamp(200px,32vh,320px) + 45px);color:var(--muted)}
.rk-cand .rk-3d .btn{width:auto}
.rk-nums{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12.5px;color:var(--muted)}
.rk-num b{font-weight:700;font-size:18px;line-height:1;color:var(--text);font-variant-numeric:tabular-nums}
.rk-clips{display:flex;flex-wrap:wrap;gap:6px}
[data-fk="result-model"] .rv-ctl select{display:none}
.rk-clips .btn.is-on{border-color:var(--accent-line);color:var(--accent-text)}
.rk-why{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:18px;font-size:13px;color:var(--muted)}
.rk-why input{flex:1 1 280px;max-width:560px;height:var(--h-md);padding:0 10px;border:1px solid var(--line-strong);border-radius:var(--r-md);background:var(--surface-2);color:var(--text);font:inherit}
.rk-free{font-size:12px;color:var(--muted)}
.rk-kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:5px 16px;margin:0;font-size:12.5px}
.rk-kv dt{color:var(--muted)}
.rk-kv dd{margin:0;overflow-wrap:anywhere}
.rk-done{margin:20px 0 0}
.rk-done p{margin:0}
.rk-done .rk-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.rk-quiet{margin-top:36px;padding-top:14px;border-top:1px solid var(--line);font-size:12px;color:var(--muted)}
.rk-cands{display:grid;grid-template-columns:repeat(var(--n,3),minmax(0,1fr));gap:16px;margin-top:16px}
.rk-cand{position:relative;display:flex;flex-direction:column;align-items:stretch;gap:10px;min-width:0;padding:14px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1);color:var(--text);text-align:center;transition:transform var(--t-base) var(--ease),border-color var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease)}
.rk-cand.can:hover{transform:translateY(-3px);border-color:var(--accent-line);box-shadow:var(--shadow-md),var(--glow-violet)}
.rk-cand.can .rk-choose{cursor:pointer}
.rk-cand.is-chosen,.rk-cand.is-picked{border-color:var(--accent-line);box-shadow:0 0 0 2px var(--accent-line),var(--glow-violet)}
.rk-cand.not-picked{opacity:.6}
.rk-choose{display:flex;flex-direction:column;gap:10px}
.rk-cand-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.rk-cand-head b{font:700 15px/1.2 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em;text-align:left}
.rk-cand figure{margin:0;min-width:0}
.rk-cand figcaption{margin-top:6px;font-size:11.5px;line-height:1.35;color:var(--faint)}
.rk-facts{font-size:12px;color:var(--muted)}
.rk-differs{margin:0;padding:0;list-style:none;font-size:12px;color:var(--accent-text)}
.rk-cand .btn{width:100%}
.rk-cand .rk-why{margin-top:auto;min-width:0}
.rk-cand .rk-why input{width:100%;min-width:0}
.rk-cand .btn,.rk-why input{scroll-margin-block:16px}
.rk-cand.not-picked .btn{display:none}
.rk-split{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:16px 32px}
.rk-split p{margin:0;font-size:13px;max-width:70ch}
@media (max-width:1100px){.rk-col{padding:18px 16px 64px}.rk-split{grid-template-columns:1fr}}
@media (max-width:720px){.rk-cands{grid-template-columns:minmax(0,1fr)}}
@media (prefers-color-scheme:light){:root:not([data-theme="dark"]) .rk-flag{color:#fff}}
:root[data-theme="light"] .rk-flag{color:#fff}
</style>`;

registerReviewKind('take', { data, files, render: takeView, onSubmit, css: RECIPE_CSS });
