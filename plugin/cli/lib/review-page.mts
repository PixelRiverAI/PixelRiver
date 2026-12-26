// A review inside the Home page (./home-page.mts): one item on the stage, the strip of them all, the panel for words.
// The Home page shows it at `#/review/<id>` and goes back to Home when it is sent. This module holds what every kind of
// review shares: the shell, the strip, the stage with its views (One, Side by side, Flip, the lens under a held Z), the
// notes (./note-kit.mts), the item views by kind (./review-media.mts) and the send plumbing. A kind (a round of items to
// mark: ./review-round.mts) registers what differs:
//
//   registerReviewKind(name, { data, files, render, uses, onSubmit })
//     data(root, id, ctx)      the review `id` as data for the page, or null when this kind has no such review
//     files(root, ctx)         the files the page may show, at the indices the data names (`f/<n>`); a sparse list
//     render                   the kind's part of the page: browser code, sent as source text, run with the shell's parts
//     uses                     functions the render calls, by name (optional): sent as source text beside it and given
//                              to it as its second argument, so they can be tested in Node as they are
//     onSubmit(form, root, ctx) a send of the page for a review of this kind: `{ json }`
//     css                      the kind's own styles (optional)
//
// Everything a review shows arrives as data and is drawn with textContent; its pictures come from the page's own
// origin by index.
import { createHash } from 'node:crypto';
import { NIGHT, NOTE_CSS, noteKit } from './note-kit.mts';
import { autoNameText } from './play.mts';
import { MEDIA_CSS, modelKit, reviewMedia } from './review-media.mts';
import { CHECKER, TOKENS } from './ui-kit.mts';
import { reviews } from './review-page.page.mjs';
import type { AutoNameTextFn, ReviewKindView, ReviewShellParts } from './review-page.page.mjs';

/** A send's form: a note carries its picture as a PNG data URL. */
export const REVIEW_MAX_BODY = 16 * 1024 * 1024;
/** The indices below this one are the Home page's own pictures; a review's files start here. */
export const REVIEW_FILES_FROM = 2;

/** The functions a kind's render is given by name, their text sent with it. */
type KindUses = Readonly<Record<string, (...args: never[]) => unknown>>;
/** What a kind registers: see the comment at the top of this file. */
type ReviewKindSpec = {
  data(root: string, id: string, ctx: object): object | null | Promise<object | null>;
  files?(root: string, ctx: object): unknown[];
  render(X: ReviewShellParts, uses: KindUses): ReviewKindView;
  uses?: KindUses;
  onSubmit?(form: URLSearchParams, root: string, ctx: object): { readonly json: unknown };
  css?: string;
};

const kinds = new Map<string, Readonly<ReviewKindSpec>>();

/**
 * Register a kind of review: see the comment at the top of this file.
 */
export function registerReviewKind(name: string, spec: ReviewKindSpec) {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,30}$/.test(name)) throw new TypeError('a review kind is named in lower-case letters, digits and dashes');
  if (typeof spec?.data !== 'function' || typeof spec?.render !== 'function') throw new TypeError(`review kind "${name}": data and render must be functions`);
  for (const k of ['files', 'onSubmit'] as const) if (spec[k] !== undefined && typeof spec[k] !== 'function') throw new TypeError(`review kind "${name}": ${k} must be a function`);
  if (spec.css !== undefined && typeof spec.css !== 'string') throw new TypeError(`review kind "${name}": css must be a string`);
  for (const [k, f] of Object.entries(spec.uses ?? {})) if (!/^[a-zA-Z][a-zA-Z0-9]{0,40}$/.test(k) || typeof f !== 'function') throw new TypeError(`review kind "${name}": uses.${k} must be a function under a plain name`);
  kinds.set(name, Object.freeze({ ...spec }));
}

/** The names of the registered kinds. */
export const reviewKinds = () => [...kinds.keys()];

/**
 * The review `id` as the page gets it: `{ review }` with `review.kind` and `review.version` (a hash of the rest),
 * `{ same: true }` when the page already has that version, or null when no kind has such a review.
 */
export async function reviewData(root: string, id: unknown, { version = null, ctx = {} }: { version?: string | null; ctx?: object } = {}) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(id)) return null;
  for (const [name, kind] of kinds) {
    const data = await kind.data(root, id, ctx);
    if (!data) continue;
    const review: Record<string, unknown> = { ...data, kind: name, id };
    review.version = createHash('sha256').update(JSON.stringify(review)).digest('hex').slice(0, 16);
    return version && version === review.version ? { same: true } : { review };
  }
  return null;
}

/** The files of every kind's reviews, by index: a sparse list (index `REVIEW_FILES_FROM` and up). */
export function reviewFiles(root: string, ctx: object = {}) {
  const list: unknown[] = [];
  for (const kind of kinds.values()) {
    const own: unknown[] = kind.files ? kind.files(root, ctx) : [];
    own.forEach((file, i) => {
      if (file && i >= REVIEW_FILES_FROM) list[i] = file;
    });
  }
  return list;
}

/** A send of the page for a review (the form names its kind): the kind's answer, or null when the form is no review's. */
export async function reviewSubmit(form: URLSearchParams, root: string, ctx: object = {}) {
  const name = form.get('review-kind');
  if (typeof name !== 'string' || !name) return null;
  const kind = kinds.get(name);
  if (!kind?.onSubmit) return { json: { ok: false, error: 'This review takes no answer.' } };
  return kind.onSubmit(form, root, ctx);
}

/** The review's styles, after the review kit's (the shell) and before nothing: the notes' and the item views' follow. */
export const REVIEW_CSS = `<style>
.app.review{position:relative;--rv-tools-h:var(--tools-h);grid-template-rows:var(--top-h) var(--rv-tools-h) minmax(0,1fr) auto;background:var(--chrome);color:var(--text);font-size:var(--fs-ui);line-height:1.45;--rv-tint:rgba(0,0,0,0)}
.app.review[hidden]{display:none}
.app.review.no-strip{--strip-w:0px}
.app.review.no-strip .rstrip{display:none}
.app.review.no-tools{--rv-tools-h:0px}
.app.review.no-tools .rv-tools{display:none}
.app.review.no-panel{--panel-w:0px}
.app.review.no-panel .rv-panel{display:none}
@media (prefers-color-scheme:light){:root:not([data-theme="dark"]) .app.review{--rv-tint:rgba(0,0,0,.1)}:root:not([data-theme="dark"]) .app.review .rv-main,:root:not([data-theme="dark"]) .app.review .sstage{background:linear-gradient(var(--rv-tint),var(--rv-tint)),#fff}}
:root[data-theme="light"] .app.review{--rv-tint:rgba(0,0,0,.1)}
:root[data-theme="light"] .app.review .rv-main,:root[data-theme="light"] .app.review .sstage{background:linear-gradient(var(--rv-tint),var(--rv-tint)),#fff}
.rv-top{color-scheme:dark;${NIGHT}}
.rv-top .shell-title{flex:0 1 auto}
.rv-home{flex:none}
.rv-where{flex:0 9999 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--bar-text);font-size:var(--fs-ui)}
.rv-pills{display:flex;align-items:center;justify-content:center;gap:var(--sp-2);min-width:0}
.rv-where-n{display:none}
.rv-top .pill{flex:none;height:26px;padding:0 11px;border-color:var(--bar-line);background:var(--bar-fill);color:var(--bar-text);white-space:nowrap;font-variant-numeric:tabular-nums}
.rv-top .pill b{color:var(--bar-strong);font-weight:600}
.rv-top .top-actions{position:relative}
.rv-unsent{position:absolute;right:0;top:calc(100% + 10px);z-index:25;display:flex;align-items:center;gap:var(--sp-3);width:max-content;max-width:min(420px,calc(100vw - 24px));padding:var(--sp-2) var(--sp-2) var(--sp-2) var(--sp-3);border-radius:var(--r-md);background:linear-gradient(var(--rej-soft),var(--rej-soft)),var(--surface-1);box-shadow:inset 0 0 0 1px var(--rej-line),var(--pop);color:var(--text)}
.rv-unsent[hidden]{display:none}
.rv-unsent>.ic{flex:none;color:var(--rej)}
.rv-unsent p{flex:1 1 auto;min-width:0}
.rv-tools .hint{color:var(--muted);font-size:var(--fs-small);white-space:nowrap}
.rv-tools .kbd{margin:0 2px}
.rv-with{display:flex;align-items:center;gap:6px;min-width:0;color:var(--muted);font-size:var(--fs-ui)}
.rv-with[hidden]{display:none}
.rv-sel{flex:0 1 auto;min-width:0;height:30px;max-width:220px;padding:0 8px;border-radius:var(--r-md);border:1px solid var(--line-field);background:var(--surface-2);color:var(--text);font:inherit;font-size:var(--fs-ui)}
.rv-main{grid-area:stage;position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--stage)}
.rv-line{flex:none;display:flex;align-items:center;gap:var(--sp-2);min-height:38px;padding:6px var(--sp-4);border-bottom:1px solid var(--line);background:var(--chrome);color:var(--text);font-weight:600}
.rv-line[hidden]{display:none}
.rv-line>.ic{flex:none;color:var(--muted)}
.rv-line.is-warn{background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);font-weight:400}
.rv-line.is-warn>.ic{color:var(--edt)}
.rv-pic{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;outline:none;touch-action:pan-y pinch-zoom}
.rv-pic:focus-visible{outline:none}
.rv-img{position:absolute;display:block;max-width:none;border-radius:var(--r-sm);box-shadow:var(--shadow-md),0 0 0 1px var(--pane-line);${CHECKER(16)};user-select:none;-webkit-user-drag:none;transition:opacity var(--t-base) var(--ease)}
.rv-img.px{image-rendering:pixelated;border-radius:0}
.rv-img.loading{opacity:0}
.rv-img[hidden],.rv-cmp[hidden]{display:none}
.rv-cmp{position:absolute;inset:0}
.rv-pane{position:absolute}
.rv-pane img{display:block;width:100%;height:100%;border-radius:var(--r-sm);box-shadow:var(--shadow-md),0 0 0 1px var(--pane-line);${CHECKER(16)};user-select:none;-webkit-user-drag:none}
.rv-pane img.px{image-rendering:pixelated;border-radius:0}
.rv-pane .tag{position:absolute;left:8px;top:8px;max-width:calc(100% - 16px);overflow:hidden;text-overflow:ellipsis}
.rv-pane.is-flip{cursor:pointer}
.rv-wait{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:4;display:flex;flex-direction:column;align-items:center;gap:var(--sp-2);width:min(460px,calc(100% - 32px));text-align:center}
.rv-wait:empty{display:none}
.rv-wait p{font-size:var(--fs-read);line-height:1.5}
.rv-wait .rv-count-line{color:var(--muted);font-size:var(--fs-ui);font-variant-numeric:tabular-nums}
.rv-wait .callout{text-align:left}
.app.review .toasts{top:12px}
.rv-act{grid-area:act;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;min-height:var(--act-h);min-width:0;padding:8px var(--sp-3) 8px var(--sp-4);border-top:1px solid var(--line);background:var(--chrome)}
.rv-titles{flex:1 1 200px;display:flex;align-items:center;gap:9px;min-width:0}
.rv-title{min-width:0;font-size:var(--fs-read);font-weight:600;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rv-sub{flex:none;color:var(--muted);font-size:var(--fs-small);white-space:nowrap;font-variant-numeric:tabular-nums}
.rv-kind{display:contents}
.rstrip{padding:0 12px 16px}
.rgroup{display:flex;flex-direction:column}
.rround{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:6px;height:36px;margin:0 -12px;padding:0 12px;background:var(--chrome);box-shadow:0 1px 0 var(--line-soft)}
.rround b{font-size:var(--fs-micro);font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);white-space:nowrap}
.rround span{color:var(--muted);font-size:var(--fs-small);font-variant-numeric:tabular-nums}
.rthumbs{display:flex;flex-direction:column;gap:10px;padding:10px 0 12px}
.rthumb{position:relative;display:block;flex:none;width:100%;aspect-ratio:16/10;border-radius:var(--r-md);overflow:hidden;background:var(--well);box-shadow:0 0 0 1px var(--pane-line);transition:box-shadow var(--t-fast) var(--ease)}
.rthumb:hover{box-shadow:0 0 0 1px var(--line-strong)}
.rthumb[aria-current="true"]{box-shadow:0 0 0 2px var(--accent-line),0 0 0 5px var(--accent-soft)}
.rthumb img{display:block;width:100%;height:100%;object-fit:contain;pointer-events:none}
.rthumb img.px{image-rendering:pixelated}
.rnum{position:absolute;left:5px;bottom:5px;height:18px;min-width:18px;padding:0 5px;border-radius:var(--r-sm);background:var(--tag);color:#fff;font:600 var(--fs-micro)/18px var(--mono);text-align:center}
.rmark{position:absolute;right:5px;top:5px;width:20px;height:20px;border-radius:50%;display:grid;place-items:center;box-shadow:0 0 0 2px rgba(0,0,0,.35)}
.rmark .ic{stroke-width:2.6}
.rmark.check{margin:0;background:var(--acc);color:var(--acc-ink)}
.rmark.x{background:var(--rej-fill);color:var(--rej-ink)}
.rnotes{position:absolute;right:5px;bottom:5px;display:inline-flex;align-items:center;gap:3px;height:18px;padding:0 5px;border-radius:var(--r-sm);background:var(--tag);color:#fff;font:600 var(--fs-micro)/18px var(--font);font-variant-numeric:tabular-nums}
.rkind{position:absolute;left:5px;top:5px;display:grid;place-items:center;height:18px;padding:0 5px;border-radius:var(--r-sm);background:var(--tag);color:#fff;font:600 var(--fs-micro)/18px var(--font)}
.rv-panel{grid-area:panel}
.rv-panel .insp-toggle .ic.chev{margin-left:auto;transition:transform var(--t-base) var(--ease)}
.rv-panel.min .insp-toggle .ic.chev{transform:rotate(180deg)}
.rv-panel-scroll{flex:1 1 auto;min-height:0;overflow:auto}
.rv-panel-foot{flex:none;display:flex;gap:var(--sp-2);padding:var(--sp-3);border-top:1px solid var(--line-soft);background:var(--chrome)}
.rv-panel-foot .btn{flex:1 1 auto}
.rv-panel .nlist{padding:var(--sp-3)}
.ngroup{display:flex;align-items:center;gap:8px;margin:6px 2px -2px}
.ngroup-empty{color:var(--muted);font-size:var(--fs-ui);margin:0 2px}
.rv-other{margin:0}
button.nfile{width:100%;padding:3px 6px;margin:-3px -6px;border-radius:var(--r-md);text-align:left}
button.nfile:hover{background:var(--hover);color:var(--text)}
.app.review .field-label{font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}
.app.review .field-label .hint{font-size:var(--fs-small);letter-spacing:0;text-transform:none}
.keys-head{margin:var(--sp-4) 0 0}
.keys-head:first-child{margin-top:var(--sp-3)}
.sheet .keys{grid-template-columns:168px minmax(0,1fr);padding:8px 0 2px}
.sheet .keys dd{color:var(--text)}
@media (max-width:1199px){.rv-tools .hint{display:none}}
/* wider than the narrow shell, the Not sent notice lies in the bar, left of the actions: nothing hangs over the tools row */
@media (min-width:901px){.rv-unsent{right:calc(100% + var(--sp-3));top:50%;transform:translateY(-50%);box-shadow:inset 0 0 0 1px var(--rej-line)}}
@media (min-width:901px) and (max-width:1199px){
.rv-unsent{max-width:min(420px,calc(100vw - 560px))}
.rv-unsent p{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rv-top:has(.rv-unsent:not([hidden])) .rv-pills{visibility:hidden}
}
@media (max-width:900px){
.app.review{grid-template-columns:minmax(0,1fr);grid-template-rows:auto var(--rv-tools-h) minmax(0,1fr) auto auto auto;grid-template-areas:"top" "tools" "stage" "strip" "act" "panel"}
.rv-top{grid-template-columns:minmax(0,1fr) auto;grid-template-rows:var(--top-h) auto;gap:0 var(--sp-2);padding:0 var(--sp-3)}
.rv-top .shell-id{grid-column:1;grid-row:1}
.rv-top .top-actions{grid-column:2;grid-row:1}
.rv-pills{grid-column:1/-1;grid-row:2;justify-content:flex-start;flex-wrap:wrap;padding-bottom:var(--sp-2)}
.rv-pills:empty{display:none}
.rv-where{display:none}
.rv-where-n{display:inline;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--bar-text);font-size:var(--fs-ui)}
.rv-tools{gap:6px;padding-inline:8px}.rv-tools .rv-with{flex:1 1 auto}.rv-tools .rv-sel{max-width:100%;flex:1 1 auto}
.rv-tools .seg-btn{padding-inline:7px}.rv-tools>.grow{display:none}
@media (max-width:459px){.rv-tools .seg-btn>span{display:none}.rv-tools .seg-btn{min-width:38px;min-height:34px}}
.rstrip{display:flex;align-items:center;gap:12px;overflow-x:auto;overflow-y:hidden;border-right:0;border-top:1px solid var(--line);padding:8px 10px}
.rgroup{flex:none;flex-direction:row;align-items:center;gap:6px}
.rround{position:static;height:auto;writing-mode:vertical-rl;transform:rotate(180deg);margin:0;padding:0 1px;background:none;box-shadow:none}
.rround span{display:none}
.rthumbs{flex-direction:row;gap:6px;padding:0}
.rthumb{width:auto;height:60px}
.rv-act{padding:8px var(--sp-3)}
.rv-panel{position:static;z-index:auto;height:38dvh;border-left:0;border-top:1px solid var(--line);box-shadow:none}
.rv-panel.min{height:auto;overflow:hidden}
.rv-panel.min>:not(.insp-toggle):not(.rv-panel-foot){display:none}
.rv-panel.min>.rv-panel-foot{display:flex;border-top:0;padding-top:0}
.rv-panel .insp-toggle{position:static;flex:none}
.app.review .nthumb{max-height:132px}
/* the Not sent notice takes the pills' row of the bar: nothing lies under it */
.rv-top .top-actions{position:static}
.rv-unsent{left:var(--sp-3);right:var(--sp-3);top:var(--top-h);height:40px;width:auto;max-width:none}
.rv-unsent p{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rv-top:has(.rv-unsent:not([hidden])){padding-bottom:calc(40px + var(--sp-2))}
.rv-top:has(.rv-unsent:not([hidden])) .rv-pills{display:none}
}
@media (max-width:560px){
.rv-top [data-fk="rv-help"]{display:none}
.rv-top{padding:0 var(--sp-2) 0 var(--sp-3)}
.rv-titles{flex-basis:100%}
.rv-sub{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
}
</style>`;

// ------------------------------------------------------------------------------------------ the browser app's types

// The browser app's types live beside its code, in review-page.page.d.mts: the page check reads them there.
export type { ReviewEnv, ReviewFields, ReviewHooks, ReviewKindView, ReviewPosted, ReviewScriptParts, ReviewShellElements, ReviewShellParts, ReviewShellState, ReviewsApi, ReviewsFn } from './review-page.page.mjs';

/** The page gets play.mts autoNameText as the namer review-page.page.d.mts declares: a check that erases. */
type Pin<T extends true> = T;
type _AutoName = Pin<typeof autoNameText extends AutoNameTextFn ? true : false>;

/**
 * What the page's script passes its app for the reviews, as source text: the `reviews` function and the parts it
 * builds with (`{ noteKit, modelKit, reviewMedia, autoName, kinds }`). The app calls `reviews(K, parts, env)`.
 */
export function reviewScriptArgs() {
  // a kind's uses go to its render as its second argument, each by its own source text
  const usesOf = (kind: ReviewKindSpec) => `{ ${Object.entries(kind.uses ?? {}).map(([k, f]) => `${k}: ${f.toString()}`).join(', ')} }`;
  const kindSource = [...kinds].map(([name, kind]) => `${JSON.stringify(name)}: ${kind.uses ? `(X) => (${kind.render.toString()})(X, ${usesOf(kind)})` : kind.render.toString()}`).join(',\n');
  return `${reviews.toString()}, { noteKit: ${noteKit.toString()}, modelKit: ${modelKit.toString()}, reviewMedia: ${reviewMedia.toString()}, autoName: ${autoNameText.toString()}, kinds: {\n${kindSource}\n} }`;
}

/** The styles a page with reviews carries after the review kit's: the review's, the notes', the item views' and each kind's. */
export const reviewStyles = () => [REVIEW_CSS, NOTE_CSS, MEDIA_CSS, ...[...kinds.values()].map((k) => k.css ?? '')].filter(Boolean).join('\n');
