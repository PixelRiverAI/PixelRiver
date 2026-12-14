// An approval of a recipe run's result: the kind of review (./review-page.mts) whose place in the Home page is
// `#/review/result-<run>` (`result-<run>-<result>` for a run with several results). It shows the result at its own size
// and at the game's scale (a preview scale, said so, when the game has no capture), placed in the game (the run's placed
// picture, captioned by what it was placed on), the checks' outcome in plain words, the recipe and preset in words, what
// it uses (never a figure) and who approves under the person's rule; Approve, or Set aside with a reason. A result whose
// check failed says that only the person can approve it, and why it failed; a result that is no picture says it cannot
// be shown here yet, with what was measured, and its Approve says it is given without a preview. The send writes one
// choice file for the run (recipe-home.mts: `by: 'person'`, `via: 'home'`); the agent's `pixelriver recipe advance
// <run>` folds it and ships an approved result, or, when nothing left in the run can spend or needs the agent, the worker
// Home starts for it (recipe-home.mts finishInHome). Its pictures are the page's files from RESULT_FILE_BASE.
// A result with frame data among its parts (a sheet and its clip) plays the clip beside the sheet: the page is given the
// frame data and the player's functions (clipFrameAt, clipFrameRect in ./review-result.page.mjs, tested in Node).
// Its look is the pick's (./review-take.mts registers it; imported here for it). What it says of the result and its run
// (the checks, how it was made, why it comes to the person, each stage's steps, the clip, the model) is read from the
// run's record in ./review-result-facts.mts.
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import { dropScan, endedWords, factWords, fileSrc, finishInHome, groundData, homeGoesOn, parseReviewId, pictureSrc, RESULT_FILE_BASE, RESULT_FILE_END, ruleOf, runBlindAspect, scanRuns, sizeOf, stagesOf, subjectWords, takeKey, takeRefOf, waitOf } from './recipe-home.mts';
import { runTag, thingOfRun, workshopThing } from './recipes/workshop-data.mts';
import { foldCase } from './paths.mts';
import { pathHolds, replacesMisfit } from './recipes/shipping.mts';
import { notCheckedOf } from './recipes/run-state.mts';
import type { ResultWait } from './recipe-home.mts';
import { registerReviewKind } from './review-page.mts';
import { clipEnded, clipFrameAt, clipFrameRect, clipPlayer, modelOffer, resultView } from './review-result.page.mjs';
import { ART_VIEWER_CSS, artViewer } from './art-viewer.mts';
import { CHECKER } from './ui-kit.mts';
import { COLOUR_PICKER_CSS, colourKit } from './colour-picker.mts';
import type { ResultPageData } from './review-result.page.mjs';
import { checksOf, clipOf, madeOf, modelOf, stageFactsOf, whyYou } from './review-result-facts.mts';
import { envOf, previewScale, SHELL, shortStages, starterOf, whyOf } from './review-take.mts';
import { partRefs, verdictMisfit, writeChoice } from './recipes/choices.mts';

type Answer = { json: { ok: true; review: unknown } | { ok: false; error: string; gone?: true } };
type Env = Readonly<Record<string, string | undefined>>;

/**
 * The run of this game whose file the result's path holds now, by its number in the thing, and that file's picture
 * (null when the path holds this run's own file, none, or a file no run of the thing shipped there).
 */
function inGameNow(root: string, run: string, rel: string, env: Env): { n: number | null; run: string | null; hash: string; src: string | null } | null {
  const holds = pathHolds(root, rel);
  if (holds.at !== 'file') return null;
  const id = thingOfRun(root, run, { env });
  const th = id ? workshopThing(root, id, { env }) : null;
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
 * The stamp of the result on show (its take, and each take of its parts): a send names it, and one made for another take
 * of the result or of a part is refused.
 */
const stampOf = (w: ResultWait) => {
  const parts = (w.cur.view.results.find((r) => r.name === w.result)?.parts ?? []).map((p) => (p.take ? `${p.name}:${p.take.step}.${p.take.output}:${p.take.attempt}:${p.take.index ?? ''}@${p.take.run ?? ''}=${p.take.hash}` : `${p.name}:-`));
  return createHash('sha256').update(w.take ? [`${takeKey(w.take)}=${w.take.hash}`, ...parts].join('|') : '-').digest('hex').slice(0, 16);
};

/**
 * What "replaces Run N" names for the result on show: the run whose file is at its path now and that file's hash, while
 * that run's files there and beside it are as it shipped them (shipping.mts replacesMisfit); else null.
 */
function replacing(root: string, w: ResultWait, rel: string | null, now: ReturnType<typeof inGameNow>): { run: string; hash: string } | null {
  if (rel === null || !now || now.run === null || now.n === null) return null;
  const named = { run: now.run, hash: now.hash };
  return replacesMisfit(root, w.cur, w.result, rel, named) === null ? named : null;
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
  return { locked: null, pick: null, review: '', eyebrow: 'No longer waiting', stages: [], details: [], measured: '', sprite: null, clip: null, placed: null, notPicture: null, model: null, checks: [], failed: null, notChecked: null, now: null, replaces: null, made: [], who: [], path: null, says: '', saysLong: '', approve: '', done: null, verdict: null, homeGoes: false, why: null, ignored: null, take: null, ground: { src: null, w: 0, h: 0, words: '' }, scale: { k: 1, known: false, words: '' } };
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
  // a path that holds another file now: the result takes its place
  // a path that holds another run's file now (or a file no run of it shipped): the result takes its place
  const there = path !== null ? pathHolds(root, path) : null;
  const now = path !== null && w.state === 'wait' ? inGameNow(root, w.run, path, env) : null;
  // "replaces Run N" only while that run's files are as it shipped them (a part changed by hand is "the file there")
  const shownRun = replacing(root, w, path, now);
  const replacingAny = now !== null || (there !== null && there.at === 'file' && w.take !== null && there.hash !== w.take.hash);
  // the run by its number in its thing, as the Workshop names it
  const tag = runTag(root, w.run, { env });
  const named = tag ? `${tag.thing}, Run ${tag.n}` : what.replace(/^the /, '');
  const Named = `${named.charAt(0).toUpperCase()}${named.slice(1)}`;
  const c = w.choice?.choice ?? null;
  const verdict = w.state === 'sent' ? (c?.kind === 'approve' ? 'approved' : 'set-aside') : w.state === 'done' ? (view?.approved ? 'approved' : 'set-aside') : null;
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
    eyebrow: `${w.cur.model.recipe.title}${w.cur.model.recipe.results.length > 1 ? ` · ${w.result}` : ''}`,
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
    // what "replaces Run N" names: an approval sent from this page carries it, and the agent replaces only that file
    replaces: shownRun ? shownRun.hash : null,
    notPicture: w.take && !size ? `${factWords(w.take.facts) || 'a file'} · no preview` : w.take && !w.slots.sprite ? 'not on this machine' : null,
    model,
    checks,
    failed: failed ? { say: failed.short ?? 'failed', long: failed.long } : null,
    notChecked: notChecked ? notChecked.say : null,
    made: madeOf(root, w, env),
    who,
    path,
    says: path === null ? 'no path yet' : replacingAny ? (shownRun && now && now.n !== null ? `replaces Run ${now.n}` : 'replaces the file there') : `to ${path}`,
    saysLong: `Approve: it goes into the game${path ? ` at ${path}` : ''}${replacingAny ? `, in place of ${shownRun && now && now.n !== null ? `Run ${now.n}'s file` : 'the file'} there now` : ''}. Set aside: nothing goes into the game, and your reason goes with it. Neither spends anything.`,
    // a model is seen in the 3D viewer
    approve: w.take && !size && !model ? 'Approve unseen' : failed ? 'Approve as is' : 'Approve',
    done: w.state === 'sent'
      ? (verdict === 'approved' ? (homeGoes ? 'Approved · going into the game' : 'Approved · recorded') : 'Set aside · recorded')
      : w.state === 'done' ? (verdict === 'approved' ? 'Approved · your agent has it' : 'Set aside · your agent has it') : null,
    verdict,
    homeGoes,
    why: said,
    ignored: w.ignored ? `Not taken: ${w.ignored.why}` : null,
    take: w.take ? takeKey(w.take) : null,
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
  // the page said "replaces Run N": the approval is the owner's yes to replace that run's files, as they were shown
  const path = view?.out ?? null;
  const now = action === 'approve' && path !== null ? inGameNow(root, w.run, path, env) : null;
  const shown = form.get('replaces');
  const named = replacing(root, w, path, now);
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

/** The approval's own styles, after the pick's (RECIPE_CSS in ./review-take.mts). */
export const RESULT_CSS = `<style>
.rk-appr{display:grid;grid-template-columns:minmax(0,1fr) minmax(240px,300px);gap:28px;margin-top:22px;align-items:start}
.rk-look{display:flex;flex-direction:column;gap:12px;min-width:0;padding:14px 16px 16px;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1)}
.rk-look h3{margin:0;font-size:13px}
.rk-clip{display:inline-flex;align-items:center;gap:8px}
.rk-clip-n{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.rk-meas{margin-left:8px;font:400 12px/1.3 var(--font-ui);color:var(--muted)}
.rk-val{color:var(--muted)}
.rk-dot{display:inline-block;flex:none;width:7px;height:7px;margin-top:6px;border-radius:50%;background:var(--rej)}
.rk-fail{color:var(--rej)}
.rk-verdict .rk-says{display:inline-flex;align-items:center;gap:6px}
.rk-rec section{padding:0 0 16px}
.rk-rec section+section{padding-top:16px;border-top:1px solid var(--line)}
.rk-rec h3{margin:0 0 6px;font:700 13px/1.3 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.rk-rec p{margin:6px 0 0;font-size:13px;max-width:60ch}
.rk-checks{list-style:none;margin:6px 0;padding:0;display:grid;gap:6px;font-size:13px}
.rk-checks li{display:flex;gap:8px;align-items:flex-start}
.rk-tk{display:inline-flex;align-items:center;justify-content:center;flex:none;width:17px;height:17px;border-radius:50%;border:1.5px solid var(--acc-line);color:var(--acc);margin-top:1px}
.rk-checks li.no{color:var(--rej);font-weight:600}
.rk-checks li.no .rk-tk{border-color:var(--rej-edge);background:var(--rej-edge);color:#fff}
.rk-verdict{position:sticky;bottom:0;margin-top:26px;padding:14px 18px;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--glass,var(--surface-1));-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);box-shadow:var(--shadow-md)}
.rk-verdict .rk-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px}
.rk-says{flex:1;min-width:260px;font-size:13px;color:var(--muted)}
.rk-only{display:flex;gap:10px;align-items:flex-start;margin:0 0 12px;font-size:13px}
.rk-only .ic{flex:none;color:var(--rej);margin-top:2px}
.rk-aside{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
.rk-aside label{font-size:13px;color:var(--muted)}
.rk-aside input{flex:1 1 280px;max-width:520px;height:var(--h-md);padding:0 10px;border:1px solid var(--line-strong);border-radius:var(--r-md);background:var(--surface-2);color:var(--text);font:inherit}
.is-result .rk-sits li{padding:0}
.rk-st{position:relative;display:flex;flex-direction:column;gap:2px;width:100%;height:100%;margin:0;padding:8px 14px 8px 16px;border:0;border-radius:inherit;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background var(--t-fast) var(--ease)}
.rk-st:hover{background:var(--hover)}
.rk-st[aria-expanded="true"]{background:var(--press);box-shadow:inset 0 -2px 0 var(--accent-line)}
.rk-st b{display:inline-flex;align-items:center;gap:5px}
.rk-who{display:inline-grid;place-items:center;width:15px;height:15px;border-radius:50%;background:var(--edt-soft);color:var(--edt)}
.rk-who.is-agent{background:transparent;border:1px dashed var(--info-line);color:var(--info)}
.rk-sd{margin:10px 0 0;padding:12px 16px 14px;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-sm);animation:rk-sd-in var(--t-base) var(--ease)}
@keyframes rk-sd-in{from{opacity:0;transform:translateY(-4px)}}
.rk-sd-top{display:flex;align-items:center;gap:10px;margin:0 0 8px}
.rk-sd-top h3{margin:0;font:700 14px/1.3 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em}
.rk-sd-tip{flex:1;min-width:0;color:var(--muted);font-size:12px}
.rk-sd-step+.rk-sd-step{margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
.rk-sd-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;font-size:12.5px}
.rk-sd-is{display:inline-flex;align-items:center;height:20px;padding:0 7px;border:1px solid var(--line-strong);border-radius:var(--r-sm);background:var(--surface-2);color:var(--muted);font:600 11px/1 var(--font-ui);letter-spacing:.02em}
.rk-sd-who{display:inline-flex;align-items:center;gap:5px;color:var(--muted)}
.rk-sd-says{font-weight:600}
.rk-sd-says.t-done{color:var(--acc)}.rk-sd-says.t-bad{color:var(--rej)}.rk-sd-says.t-you{color:var(--edt)}.rk-sd-says.t-later,.rk-sd-says.t-skipped{color:var(--faint)}
.rk-sd-n{margin-left:auto;font:600 12px/1 var(--font-code);color:var(--muted);font-variant-numeric:tabular-nums}
.rk-sd-body{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px 28px;margin-top:10px}
.rk-sd-facts{display:grid;gap:8px;min-width:180px}
.rk-sd-facts:empty{display:none}
.rk-sd-kv .rk-val,.rk-sd-checks .rk-val{color:var(--text);font-variant-numeric:tabular-nums}
.rk-sd-checks{margin:0}
.rk-checks li.is .rk-tk{border-style:dashed;border-color:var(--line-strong)}
.rk-sd-err{display:flex;gap:6px;align-items:flex-start;margin:0;max-width:60ch;color:var(--rej);font-size:12.5px}
.rk-sd-err .ic{flex:none;margin-top:2px}
.rk-sd-pics{display:flex;flex-wrap:wrap;gap:8px}
.rk-sd-pic{display:grid;place-items:center;width:64px;height:64px;padding:3px;border:1px solid var(--line);border-radius:var(--r-md);overflow:hidden;color:inherit;${CHECKER(8)};transition:transform var(--t-fast) var(--ease-pop),border-color var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease)}
button.rk-sd-pic{cursor:zoom-in}
button.rk-sd-pic:hover{transform:translateY(-2px);border-color:var(--accent-line);box-shadow:var(--glow-violet)}
.rk-sd-pic.is-cur{border-color:var(--accent-line);box-shadow:0 0 0 1px var(--accent-line)}
.rk-sd-pic img{display:block;max-width:100%;max-height:100%;object-fit:contain}
.rk-sd-pic img.px{image-rendering:pixelated}
@media (max-width:1100px){.rk-appr{grid-template-columns:1fr;gap:18px}}
@media (max-width:560px){.is-result .rk-sits li{flex:1 1 104px}}
${ART_VIEWER_CSS}
${COLOUR_PICKER_CSS}
</style>`;

registerReviewKind('result', { data, files, render: resultView, uses: { clipPlayer, clipFrameAt, clipFrameRect, clipEnded, modelOffer, artViewer, colourKit }, onSubmit, css: RESULT_CSS });
