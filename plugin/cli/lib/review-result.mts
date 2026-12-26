// An approval of a recipe run's result: the kind of review (./review-page.mts) whose place in the Home page is
// `#/review/result-<run>` (`result-<run>-<result>` for a run with several results). It shows the result at its own size
// and at the game's scale (a preview scale, said so, when the game has no capture), placed in the game (the run's placed
// picture, captioned by what it was placed on), the checks' outcome in plain words, the recipe and preset in words, what
// it uses (never a figure) and who approves under the person's rule; Approve, or Set aside with a reason. A result whose
// check failed says that only the person can approve it, and why it failed; a model opens in the 3D viewer and a sound
// plays; a file no page can show says so, with what was measured, and Approve says it is unseen. The parts of one piece
// of work that wait together are all on the page by name, and one Approve, which says how many, takes them. The send
// writes one choice file for each result (recipe-home.mts: `by: 'person'`, `via: 'home'`), which names the file the page
// said it replaces; the agent's `pixelriver recipe advance <run>` folds it and ships an approved result, or, when nothing
// left in the run can spend or needs the agent, the worker Home starts for it (recipe-home.mts finishInHome). Its
// pictures are the page's files from RESULT_FILE_BASE.
// A result with frame data among its parts (a sheet and its clip) plays the clip beside the sheet: the page is given the
// frame data and the player's functions (clipFrameAt, clipFrameRect in ./review-result.page.mjs, tested in Node).
// Its look is the pick's (./review-take.mts registers it; imported here for it). What it says of the result and its run
// (the checks, how it was made, why it comes to the person, each stage's steps, the clip, the model) is read from the
// run's record in ./review-result-facts.mts.
import { createHash } from 'node:crypto';
import { dropScan, endedWords, factWords, fileSrc, finishInHome, groundData, homeGoesOn, parseReviewId, RESULT_FILE_BASE, RESULT_FILE_END, ruleOf, runBlindAspect, scanRuns, sizeOf, stagesOf, subjectWords, takeKey, takeRefOf, togetherWith, waitOf } from './recipe-home.mts';
import { runTag } from './recipes/workshop-data.mts';
import { notCheckedOf } from './recipes/run-state.mts';
import type { ResultWait } from './recipe-home.mts';
import { registerReviewKind } from './review-page.mts';
import { clipEnded, clipFrameAt, clipFrameRect, clipPlayer, modelOffer, resultView } from './review-result.page.mjs';
import { artViewer } from './art-viewer.mts';
import { colourKit } from './colour-picker.mts';
import { RESULT_CSS } from './review-result-style.mts';
import type { ResultPageData } from './review-result.page.mjs';
import { checksOf, clipOf, inGameNow, inTheWay, madeOf, modelOf, partName, shownAs, stageFactsOf, thingRead, whyYou } from './review-result-facts.mts';
import { envOf, previewScale, SHELL, shortStages, starterOf, whyOf } from './review-take.mts';
import { partRefs, verdictMisfit, writeChoice } from './recipes/choices.mts';

type Answer = { json: { ok: true; review: unknown } | { ok: false; error: string; gone?: true } };
/**
 * The stamp of the result on show (its take, and each take of its parts): a send names it, and one made for another take
 * of the result or of a part is refused.
 */
const stampOf = (w: ResultWait) => {
  const parts = (w.cur.view.results.find((r) => r.name === w.result)?.parts ?? []).map((p) => (p.take ? `${p.name}:${p.take.step}.${p.take.output}:${p.take.attempt}:${p.take.index ?? ''}@${p.take.run ?? ''}=${p.take.hash}` : `${p.name}:-`));
  return createHash('sha256').update(w.take ? [`${takeKey(w.take)}=${w.take.hash}`, ...parts].join('|') : '-').digest('hex').slice(0, 16);
};

/**
 * The parts of one piece of work that wait beside this result (togetherWith), with the stamp one approval of them all
 * names: each part's take, and what is in the way at its path. Null for a result that waits alone.
 */
function togetherOf(root: string, w: ResultWait, env: ReturnType<typeof envOf>) {
  const waits = togetherWith(w, scanRuns(root, env).waits);
  if (waits.length < 2) return null;
  const thing = thingRead(root, w.run, env);
  const parts = waits.map((x) => {
    const path = x.cur.view.results.find((r) => r.name === x.result)?.out ?? null;
    return { w: x, way: inTheWay(root, x, path, path !== null ? inGameNow(root, x.run, path, env, thing) : null) };
  });
  const stamp = createHash('sha256').update(parts.map((p) => `${p.w.result}=${stampOf(p.w)}>${p.way ? (p.way.named?.hash ?? 'stays') : '-'}`).join('|')).digest('hex').slice(0, 16);
  // where they go, in a word: the one folder they share
  const folders = [...new Set(parts.map((p) => p.w.cur.view.results.find((r) => r.name === p.w.result)?.out?.replace(/[^/]*$/, '') ?? null))];
  return { parts, stamp, to: folders.length === 1 ? folders[0] : null };
}

/**
 * The pick's place in Home (`#/review/<aspect>`) when a result review id names a run the bake-off of its aspect decides
 * (recipe-home.mts blindAspectOf: a trial run while that bake-off is undecided), else null.
 */
function blindPick(root: string, id: string): { to: string; aspect: string } | null {
  const p = parseReviewId(id);
  const aspect = p?.kind === 'result' ? runBlindAspect(root, p.run) : null;
  return aspect !== null ? { to: `#/review/${aspect}`, aspect } : null;
}

/** The fields of a page with nothing to look at (one whose run no longer waits on it). */
function emptyPage(): Omit<ResultPageData, 'where' | 'state' | 'title' | 'lede'> {
  return { locked: null, pick: null, review: '', eyebrow: 'No longer waiting', stages: [], details: [], measured: '', sprite: null, clip: null, placed: null, notPicture: null, model: null, sound: null, part: null, checks: [], failed: null, notChecked: null, now: null, replaces: null, over: null, made: [], who: [], path: null, says: '', saysLong: '', together: null, approve: '', unseen: '', done: null, verdict: null, homeGoes: false, why: null, ignored: null, take: null, ground: { src: null, w: 0, h: 0, words: '' }, scale: { k: 1, known: false, words: '' } };
}

/**
 * The approval `id` as the page gets it, or null for another id, a run that is not here, or an approval that is the
 * agent's. Beside the shell's fields: its state (`ended`: the run no longer waits on it, with what happened), the
 * words, the stages, the result's pictures and their scales, the checks, how it was made, who approves and why, and
 * the path it ships to.
 */
export function data(root: string, id: string, ctx?: unknown): (ResultPageData & typeof SHELL) | null {
  const env = envOf(ctx);
  const w = waitOf(root, id, env);
  if (!w || w.kind !== 'result') {
    // a result of a trial run that a bake-off's pick decides: the pick's link, and nothing of the run (blind until then)
    const blind = blindPick(root, id);
    if (blind) {
      // the heading names the aspect ("Enemy sprites"); the lede is the Pick button's title, never a sentence on the page
      const name = blind.aspect.replace(/-/g, ' ');
      return { ...SHELL, ...emptyPage(), eyebrow: 'Bake-off', where: 'Your pick decides', state: 'blind', title: `${name.charAt(0).toUpperCase()}${name.slice(1)}`, lede: 'A bake-off decides this result: your pick approves the winner.', pick: blind.to };
    }
    const ended = /^result-/.test(id) ? endedWords(root, id, env) : null;
    return ended ? { ...SHELL, ...emptyPage(), where: 'No longer waiting', state: 'ended', title: ended.title, lede: ended.lede } : null;
  }
  const scan = scanRuns(root, env);
  const g = groundData(scan.ground, w.slots.ground);
  const what = subjectWords(w.cur);
  const What = `${what.charAt(0).toUpperCase()}${what.slice(1)}`;
  const view = w.cur.view.results.find((r) => r.name === w.result);
  const checks = checksOf(root, w, env);
  const failed = checks.find((c) => !c.pass && view?.failedChecks.includes(c.step)) ?? null;
  const size = w.take ? sizeOf(w.take.facts) : null;
  const placedSize = w.placed ? sizeOf(w.placed.facts) : null;
  const path = view?.out ?? null;
  // another file at its path now: "replaces Run N" only while that run's files are as it shipped them, else "the file there"
  const now = path !== null && w.state === 'wait' ? inGameNow(root, w.run, path, env) : null;
  const way = w.state === 'wait' ? inTheWay(root, w, path, now) : null;
  // the run by its number in its thing, as the Workshop names it
  const tag = runTag(root, w.run, { env });
  const part = partName(w);
  const beside = w.state === 'wait' ? togetherOf(root, w, env) : null;
  const c = w.choice?.choice ?? null;
  const verdict = w.state === 'sent' ? (c?.kind === 'approve' ? 'approved' : 'set-aside') : w.state === 'done' ? (view?.approved ? 'approved' : 'set-aside') : null;
  // a part answered alone is named: the rest of the run is not what this answers (approved, it may have been with them)
  const alone = part !== null && !beside && verdict !== 'approved' ? ` · ${part}` : '';
  const named = tag ? `${tag.thing}${alone}, Run ${tag.n}` : `${what.replace(/^the /, '')}${alone}`;
  const Named = `${named.charAt(0).toUpperCase()}${named.slice(1)}`;
  const said = w.state === 'sent' ? (c?.why ?? null) : (view?.approved ?? view?.setAside)?.why ?? null;
  const rule = ruleOf(root, env);
  const unread = w.approver?.who === 'person' && /^(pixelriver\/project\.json does not read|the art approval rule is no rule)/.test(w.approver.why);
  const who = w.state === 'wait' ? whyYou(rule, w.cur.header.aspect, unread) : [{ say: verdict === 'approved' ? 'approved' : 'set aside', long: verdict === 'approved' ? 'You approved it.' : 'You set it aside.', fail: false }];
  // a check the run was asked to skip never ran: it never reads as passed
  const notChecked = view ? notCheckedOf(w.cur.header, view) : null;
  const checksLine = failed ? 'one of its checks failed' : notChecked ? `${notChecked.checks.length === 1 ? 'a check' : 'checks'} never ran (skipped by ${notChecked.by === 'owner' ? 'the owner' : 'the agent on its own'})` : !checks.length ? 'it has no check' : 'every check passed';
  const scale = g.scale.known ? g.scale.k : size ? previewScale(size.w, size.h) : 1;
  const model = modelOf(w);
  const placedOn = w.placedOn === 'capture' ? 'placed on a capture of the game: a picture of it there, not the running game' : w.placedOn === 'plain' ? 'placed on a plain ground: the game had no capture when it was placed' : 'placed by the run: a picture of it, not the running game';
  const placedSay = w.placedOn === 'capture' ? 'in game' : w.placedOn === 'plain' ? 'plain ground' : 'placed';
  // an approval Home went on from itself: it is going into the game, no agent needed
  const homeGoes = w.state === 'sent' && w.choice !== null && homeGoesOn(root, w.run, w.choice.name);
  const shown = shownAs(root, w);
  const kinds = beside ? beside.parts.map((p) => shownAs(root, p.w)) : [shown];
  // what Approve says: how many it takes, and how many of those no page can show (`and`: as many more)
  const approveWords = (and: number) => {
    const unseen = kinds.filter((k) => k.as === 'file').length + and;
    if (kinds.length === 1) return unseen ? 'Approve unseen' : failed ? 'Approve as is' : 'Approve';
    return unseen === kinds.length ? `Approve ${unseen} unseen` : `Approve all ${kinds.length}${unseen ? `, ${unseen} unseen` : ''}`;
  };
  // what is in the way at the paths, counted over every result this answer is for
  const ways = beside ? beside.parts.map((p) => p.way) : [way];
  const replaced = ways.filter((x) => x?.named).length;
  const taken = ways.filter((x) => x && !x.named).length;
  const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
  const over = beside ? [replaced ? `replaces ${files(replaced)}` : '', taken ? `${taken} path${taken === 1 ? '' : 's'} taken` : ''].filter(Boolean).join(' · ') || null
    : way === null ? null : way.named === null ? 'path taken' : way.n !== null ? `replaces Run ${way.n}` : 'replaces the file there';
  const stages = shortStages(stagesOf(w.cur, null, '', { word: 'approve', says: w.state === 'wait' ? 'your approval' : w.state === 'sent' ? 'recorded' : 'answered' }));
  return {
    ...SHELL,
    ...g,
    where: w.state === 'wait' ? 'Approve the result' : 'Your answer',
    locked: null,
    pick: null,
    state: w.state,
    review: stampOf(w),
    // the run is named by where it was opened from (its lane in the Workshop), never by its id
    eyebrow: `${w.cur.model.recipe.title}${part === null && w.cur.model.recipe.results.length > 1 ? ` · ${w.result}` : ''}`,
    title: w.state === 'wait' ? `Approve ${named}?` : verdict === 'approved' ? `${Named}: approved` : `${Named}: set aside`,
    // the long form: the page's title text, never a paragraph
    lede: `${What}, made by the ${w.cur.model.recipe.title} recipe: ${checksLine}. ${w.state === 'wait' ? 'Approving records your answer; then it goes into the game. Neither answer spends anything.' : ''}`.trim(),
    stages,
    details: stageFactsOf(root, w, stages, env),
    // a model's faces are the number under its viewer
    measured: w.take ? factWords(w.take.facts, { faces: model === null || model.faces === null }) : '',
    sprite: w.take && size && w.slots.sprite ? { src: fileSrc(w.slots.sprite), w: size.w, h: size.h, scale, caption: g.scale.known ? `×${scale}` : `×${scale} preview`, long: g.scale.known ? `×${scale}, the game's scale` : `×${scale}, a preview: the game has no capture yet, so its scale is not known` } : null,
    clip: w.take && w.slots.sprite ? clipOf(root, w, size, { k: scale, known: g.scale.known }) : null,
    placed: w.placed && placedSize && w.slots.placed ? { src: fileSrc(w.slots.placed), w: placedSize.w, h: placedSize.h, caption: placedSay, long: placedOn, plain: w.placedOn !== 'capture' } : null,
    now: now && now.src ? { src: now.src, caption: 'In game now', long: `In the game now at ${path ?? ''}${now.n !== null ? `: Run ${now.n}'s` : ''}` } : null,
    // the file the page says it replaces: an approval sent from this page carries it, and only that file is replaced
    replaces: way?.named?.hash ?? null,
    over,
    notPicture: w.take && !w.slots.sprite ? 'not on this machine' : w.take && shown.as !== 'picture' && shown.as !== 'sound' ? `${factWords(w.take.facts) || 'a file'} · no preview` : null,
    model,
    sound: shown.as === 'sound' ? shown.src : null,
    part,
    checks,
    failed: failed ? { say: failed.short ?? 'failed', long: failed.long } : null,
    notChecked: notChecked ? notChecked.say : null,
    made: madeOf(root, w, env),
    who,
    path,
    says: over ?? (beside ? (beside.to !== null ? `to ${beside.to || 'the game'}` : 'to their own paths') : path === null ? 'no path yet' : `to ${path}`),
    saysLong: beside
      ? `All ${beside.parts.length} go ${beside.to ? `to ${beside.to}` : 'into the game'}${replaced ? `; ${replaced} replace${replaced === 1 ? 's' : ''} a file there` : ''}${taken ? `; ${taken} need${taken === 1 ? 's' : ''} another path, as the file there stays` : ''}`
      : !path ? 'Your agent gives it a path' : way === null ? `Goes to ${path}` : way.named === null ? `The file at ${path} stays: your agent gives this another path` : `Replaces ${way.n !== null ? `Run ${way.n}’s file at ` : ''}${path}`,
    approve: approveWords(0),
    unseen: approveWords(shown.as === 'file' ? 0 : 1),
    done: w.state === 'sent'
      ? (verdict === 'approved' ? (homeGoes ? 'Approved · going into the game' : 'Approved · recorded') : 'Set aside · recorded')
      : w.state === 'done' ? (verdict === 'approved' ? 'Approved · your agent has it' : 'Set aside · your agent has it') : null,
    verdict,
    homeGoes,
    why: said,
    ignored: w.ignored ? `Not taken: ${w.ignored.why}` : null,
    take: w.take ? takeKey(w.take) : null,
    together: beside ? { stamp: beside.stamp, parts: beside.parts.map((p, i) => ({
      name: partName(p.w) ?? p.w.result, result: p.w.result, review: p.w.review, stamp: stampOf(p.w),
      as: kinds[i].as, picture: kinds[i].as === 'picture' && kinds[i].src !== null && kinds[i].size ? { src: kinds[i].src, w: kinds[i].size.w, h: kinds[i].size.h } : null,
    })) } : null,
  };
}

/** The result's pictures and the ground, by index (see recipe-home.mts scanRuns): only the files of the reviews there are. */
export function files(root: string, ctx?: unknown): string[] {
  const out: string[] = [];
  try {
    scanRuns(root, envOf(ctx)).files.forEach((f, n) => {
      if (n >= RESULT_FILE_BASE && n <= RESULT_FILE_END) out[n] = f;
    });
  } catch {
    return [];
  }
  return out;
}

/**
 * A send of the page: `action=approve` or `action=set-aside` with `stamp` (the result it was made for) and `why`
 * (needed to set aside). Refused for a review that no longer waits on the person, a second send, a result that changed
 * or does not fit an answer now; else it writes one choice file and answers with the review as it is now.
 */
export function onSubmit(form: URLSearchParams, root: string, ctx?: unknown): Answer {
  const refuse = (error: string, gone = false): Answer => ({ json: gone ? { ok: false, error, gone: true } : { ok: false, error } });
  const id = form.get('review') ?? '';
  const env = envOf(ctx);
  const w = waitOf(root, id, env);
  if (!w || w.kind !== 'result') return refuse(blindPick(root, id) ? 'The bake-off\'s pick decides this result. Open the pick.' : 'This approval is no longer open. Go back to Home.', true);
  const action = form.get('action');
  if (action !== 'approve' && action !== 'set-aside') return refuse('Unknown action.');
  if (w.state !== 'wait') return refuse(w.state === 'sent' ? 'Your answer is recorded already: your agent goes on from it.' : 'This result was answered already.');
  if (form.get('stamp') !== stampOf(w) || !w.take) return refuse('The result changed while you looked. The page shows it again.');
  const why = whyOf(form.get('why'));
  if (why === false) return refuse('Say why in one line of at most 2000 characters.');
  if (action === 'set-aside' && !why) return refuse('Say why you set it aside: your agent reads it when it makes this again.');
  const take = takeRefOf(w.take);
  // what the page showed: the result's take and each part's (the stamp held them)
  const view = w.cur.view.results.find((r) => r.name === w.result);
  const shownParts = view ? partRefs(view) : [];
  const parts = action === 'approve' && shownParts.length ? shownParts : null;
  if (verdictMisfit(w.cur, w.result, take, null, shownParts) !== null) return refuse('This result cannot be answered now. Go back to Home.');
  // the page said it replaces the file at the path: the approval is the owner's yes to that, for the file it showed. The
  // parts beside it on the same word: each approval is written as its own, for the takes and files the page showed
  if (action === 'approve' && form.has('all')) {
    const beside = togetherOf(root, w, env);
    if (!beside || beside.stamp !== form.get('all')) return refuse('The results changed while you looked. The page shows them again.');
    const answers = beside.parts.map(({ w: x, way }) => {
      const r = x.cur.view.results.find((y) => y.name === x.result);
      return { x, replaces: way?.named ?? null, take: x.take ? takeRefOf(x.take) : null, parts: r ? partRefs(r) : [] };
    });
    if (answers.some((a) => a.take === null || verdictMisfit(a.x.cur, a.x.result, a.take, null, a.parts) !== null)) return refuse('These results cannot be answered now. Go back to Home.');
    try {
      const names = answers.map((a) => writeChoice(root, w.run, { kind: 'approve', result: a.x.result, ...(a.take ? { take: a.take } : {}), ...(a.parts.length ? { parts: a.parts } : {}), by: 'person', via: 'home', ...(why ? { why } : {}), ...(a.replaces ? { replaces: a.replaces } : {}) }));
      finishInHome(root, w.run, names, env, { start: starterOf(ctx) });
    } catch {
      return refuse('Home could not record your answer. Try again, or tell your agent.');
    }
    dropScan();
    return { json: { ok: true, review: data(root, id, ctx) } };
  }
  const path = view?.out ?? null;
  const now = action === 'approve' && path !== null ? inGameNow(root, w.run, path, env) : null;
  const shown = form.get('replaces');
  const named = action === 'approve' ? (inTheWay(root, w, path, now)?.named ?? null) : null;
  if (action === 'approve' && (shown ?? '') !== (named ? named.hash : '')) return refuse('What is in the game there changed while you looked. The page shows it again.');
  try {
    const name = writeChoice(root, w.run, { kind: action === 'approve' ? 'approve' : 'set-aside', result: w.result, take, ...(parts ? { parts } : {}), by: 'person', via: 'home', ...(why ? { why } : {}), ...(named ? { replaces: named } : {}) });
    // an approval whose run has nothing left that can spend or needs the agent ships at once (recipe-home.mts finishInHome)
    if (action === 'approve') finishInHome(root, w.run, name, env, { start: starterOf(ctx) });
  } catch {
    return refuse('Home could not record your answer. Try again, or tell your agent.');
  }
  dropScan();
  return { json: { ok: true, review: data(root, id, ctx) } };
}

registerReviewKind('result', { data, files, render: resultView, uses: { clipPlayer, clipFrameAt, clipFrameRect, clipEnded, modelOffer, artViewer, colourKit }, onSubmit, css: RESULT_CSS });
